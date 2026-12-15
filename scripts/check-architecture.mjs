#!/usr/bin/env node

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import ts from 'typescript'

const root = process.cwd()
const sourceRoot = path.join(root, 'src')
const configPath = path.join(root, 'config', 'architecture.config.json')
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))

const normalize = (value) => value.split(path.sep).join('/')
const relative = (value) => normalize(path.relative(root, value))
const isProductionSource = (file) =>
  /\.(?:ts|tsx)$/.test(file) &&
  !file.endsWith('.d.ts') &&
  !file.includes(`${path.sep}__tests__${path.sep}`) &&
  !/\.test\.(?:ts|tsx)$/.test(file)

function walk(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) walk(file, files)
    else if (isProductionSource(file)) files.push(path.resolve(file))
  }
  return files
}

const files = walk(sourceRoot)
const fileSet = new Set(files)

function resolveInternalImport(importer, specifier) {
  let base
  if (specifier.startsWith('@/')) base = path.join(sourceRoot, 'renderer/src', specifier.slice(2))
  else if (specifier.startsWith('@shared/')) base = path.join(sourceRoot, 'shared', specifier.slice(8))
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(importer), specifier)
  else return null

  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]) {
    const resolved = path.resolve(candidate)
    if (fileSet.has(resolved)) return resolved
  }
  return null
}

const graph = new Map()
const errors = []
const fileNames = files.map(relative)
const rules = [...config.forbiddenPatterns, ...config.forbiddenImports, ...config.forbiddenDependencies]

function matchesPrefix(file, prefix) {
  return file === prefix || file.startsWith(`${prefix}/`)
}

function appliesTo(rule, file) {
  return (
    rule.from.some((prefix) => matchesPrefix(file, prefix)) &&
    !rule.except?.some((prefix) => matchesPrefix(file, prefix))
  )
}

for (const rule of rules) {
  if (rule.optional) continue
  for (const prefix of [...rule.from, ...(rule.to ?? []), ...(rule.except ?? [])]) {
    if (!fileNames.some((name) => matchesPrefix(name, prefix))) errors.push(`${rule.id}: no source matches ${prefix}`)
  }
}

const existingEdges = new Set()
for (const rule of config.forbiddenDependencies) {
  for (const source of rule.existingSources ?? []) {
    for (const target of rule.to) existingEdges.add(`${rule.id}: ${source} -> ${target}`)
  }
}

function checkDependency(source, target) {
  if (
    !source.startsWith('src/wallet-engine/') &&
    target.startsWith('src/wallet-engine/') &&
    target !== 'src/wallet-engine/index.ts'
  )
    errors.push(`wallet-engine-public-entry-only: ${source} -> ${target}`)
  if (
    (source.startsWith('src/renderer/') || source.startsWith('src/preload/')) &&
    target.startsWith('src/wallet-engine/')
  )
    errors.push(`wallet-engine-main-process-only: ${source} -> ${target}`)
  for (const rule of config.forbiddenDependencies) {
    if (!appliesTo(rule, source) || !rule.to.some((prefix) => matchesPrefix(target, prefix))) continue
    const edge = `${rule.id}: ${source} -> ${target}`
    if (!existingEdges.delete(edge)) errors.push(edge)
  }
}

let dynamicEdges = 0
for (const file of files) {
  const name = relative(file)
  const content = fs.readFileSync(file, 'utf8')
  for (const rule of config.forbiddenPatterns) {
    if (!appliesTo(rule, name) || (rule.excludePattern && new RegExp(rule.excludePattern).test(name))) continue
    if (new RegExp(rule.pattern, 'm').test(content)) errors.push(`${rule.id}: ${name} matches /${rule.pattern}/`)
  }

  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, false)
  const imports = new Set()
  const dependencies = new Set()
  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const specifier = node.moduleSpecifier.text
      imports.add(specifier)
      const dependency = resolveInternalImport(file, specifier)
      if (dependency) dependencies.add(dependency)
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      imports.add(node.arguments[0].text)
      dynamicEdges++
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      imports.add(node.argument.literal.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  // Deferred imports cross the same boundaries without forming eager cycles.
  graph.set(file, [...dependencies])
  const targets = new Set()
  for (const specifier of imports) {
    for (const rule of config.forbiddenImports) {
      if (appliesTo(rule, name) && rule.imports.includes(specifier)) errors.push(`${rule.id}: ${name} -> ${specifier}`)
    }
    const dependency = resolveInternalImport(file, specifier)
    if (dependency) targets.add(relative(dependency))
  }
  for (const target of targets) checkDependency(name, target)
}
for (const edge of existingEdges) errors.push(`Remove obsolete dependency exception: ${edge}`)

function stronglyConnectedComponents() {
  let nextIndex = 0
  const indices = new Map()
  const lowLinks = new Map()
  const stack = []
  const onStack = new Set()
  const components = []

  function visit(node) {
    indices.set(node, nextIndex)
    lowLinks.set(node, nextIndex)
    nextIndex += 1
    stack.push(node)
    onStack.add(node)

    for (const dependency of graph.get(node) ?? []) {
      if (!indices.has(dependency)) {
        visit(dependency)
        lowLinks.set(node, Math.min(lowLinks.get(node), lowLinks.get(dependency)))
      } else if (onStack.has(dependency)) {
        lowLinks.set(node, Math.min(lowLinks.get(node), indices.get(dependency)))
      }
    }

    if (lowLinks.get(node) !== indices.get(node)) return
    const component = []
    let member
    do {
      member = stack.pop()
      onStack.delete(member)
      component.push(member)
    } while (member !== node)
    if (component.length > 1) components.push(component)
  }

  for (const file of files) if (!indices.has(file)) visit(file)
  return components
}

const fingerprint = (component) => component.map(relative).sort().join('|')
const cycles = stronglyConnectedComponents()
const actualCycles = new Set(cycles.map(fingerprint))
const allowedCycles = new Set(config.allowedCycles.map((cycle) => [...cycle].sort().join('|')))
for (const cycle of [...actualCycles].sort()) {
  if (!allowedCycles.has(cycle)) errors.push(`New import cycle:\n  ${cycle.split('|').join('\n  ')}`)
}

if (errors.length > 0) {
  console.error(`Architecture check failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`)
  for (const error of errors) console.error(`\n- ${error}`)
  process.exit(1)
}

console.log(
  `Architecture check passed: ${files.length} production files, ` +
    `${[...graph.values()].reduce((total, dependencies) => total + dependencies.length, 0)} static edges, ${dynamicEdges} literal dynamic imports, ` +
    `${cycles.length} temporary cycle exceptions.`
)
