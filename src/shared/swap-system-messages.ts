interface SwapSystemMessages {
  approval: Record<'title' | 'minimum' | 'slippage' | 'attached' | 'fee' | 'cancel' | 'approve', string>
  errors: Record<
    | 'noRoute'
    | 'noRouteOn'
    | 'locked'
    | 'disconnected'
    | 'quoteExpired'
    | 'unavailable'
    | 'invalidRoute'
    | 'balanceUnavailable'
    | 'balanceLow'
    | 'cancelled'
    | 'pending'
    | 'sendFailed',
    string
  >
}

const messages: Record<string, SwapSystemMessages> = {
  en: {
    approval: {
      title: 'Confirm swap',
      minimum: 'Minimum received',
      slippage: 'Max slippage',
      attached: 'GRAM attached',
      fee: 'Estimated fee',
      cancel: 'Cancel',
      approve: 'Swap',
    },
    errors: {
      noRoute: 'No route available for this swap',
      noRouteOn: 'No route available on {{dex}} for this swap',
      locked: 'Unlock the wallet and finish setup to swap',
      disconnected: 'Connect to TON to continue',
      quoteExpired: 'Get a new swap quote',
      unavailable: 'Unable to prepare the swap. Try again.',
      invalidRoute: 'The swap route could not be verified',
      balanceUnavailable: 'Unable to load this jetton balance',
      balanceLow: 'Insufficient balance',
      cancelled: 'Swap cancelled',
      pending: 'Wait for the previous wallet transaction to finish',
      sendFailed: 'Unable to send the swap',
    },
  },
  fr: {
    approval: {
      title: 'Confirmer le swap',
      minimum: 'Minimum reçu',
      slippage: 'Slippage maximal',
      attached: 'GRAM joints',
      fee: 'Frais estimés',
      cancel: 'Annuler',
      approve: 'Échanger',
    },
    errors: {
      noRoute: 'Aucune route disponible pour ce swap',
      noRouteOn: 'Aucune route disponible sur {{dex}} pour ce swap',
      locked: 'Déverrouille le wallet et termine sa configuration pour échanger',
      disconnected: 'Connecte-toi à TON pour continuer',
      quoteExpired: 'Obtiens une nouvelle cotation',
      unavailable: 'Impossible de préparer le swap. Réessaie.',
      invalidRoute: 'Impossible de vérifier la route du swap',
      balanceUnavailable: 'Impossible de charger le solde du jetton',
      balanceLow: 'Solde insuffisant',
      cancelled: 'Swap annulé',
      pending: 'Attends la fin de la transaction précédente du wallet',
      sendFailed: 'Impossible d’envoyer le swap',
    },
  },
  de: {
    approval: {
      title: 'Tausch bestätigen',
      minimum: 'Mindestbetrag',
      slippage: 'Maximale Slippage',
      attached: 'Beigefügte GRAM',
      fee: 'Geschätzte Gebühr',
      cancel: 'Abbrechen',
      approve: 'Tauschen',
    },
    errors: {
      noRoute: 'Keine Route für diesen Tausch verfügbar',
      noRouteOn: 'Keine Route auf {{dex}} für diesen Tausch verfügbar',
      locked: 'Entsperren Sie die Geldbörse und schließen Sie die Einrichtung ab',
      disconnected: 'Stellen Sie eine Verbindung zu TON her',
      quoteExpired: 'Holen Sie ein neues Kursangebot ein',
      unavailable: 'Der Tausch konnte nicht vorbereitet werden. Versuchen Sie es erneut.',
      invalidRoute: 'Die Tauschroute konnte nicht überprüft werden',
      balanceUnavailable: 'Das Guthaben dieses Tokens konnte nicht geladen werden',
      balanceLow: 'Guthaben reicht nicht aus',
      cancelled: 'Tausch abgebrochen',
      pending: 'Warten Sie, bis die vorherige Transaktion abgeschlossen ist',
      sendFailed: 'Der Tausch konnte nicht gesendet werden',
    },
  },
  es: {
    approval: {
      title: 'Confirmar intercambio',
      minimum: 'Mínimo a recibir',
      slippage: 'Deslizamiento máximo',
      attached: 'GRAM adjuntos',
      fee: 'Comisión estimada',
      cancel: 'Cancelar',
      approve: 'Intercambiar',
    },
    errors: {
      noRoute: 'No hay ninguna ruta disponible para este intercambio',
      noRouteOn: 'No hay ninguna ruta disponible en {{dex}} para este intercambio',
      locked: 'Desbloquee la cartera y termine de configurarla',
      disconnected: 'Conéctese a TON para continuar',
      quoteExpired: 'Obtenga una nueva cotización',
      unavailable: 'No se pudo preparar el intercambio. Vuelva a intentarlo.',
      invalidRoute: 'No se pudo verificar la ruta del intercambio',
      balanceUnavailable: 'No se pudo cargar el saldo del token',
      balanceLow: 'Saldo insuficiente',
      cancelled: 'Intercambio cancelado',
      pending: 'Espere a que termine la transacción anterior de la cartera',
      sendFailed: 'No se pudo enviar el intercambio',
    },
  },
  id: {
    approval: {
      title: 'Konfirmasi penukaran',
      minimum: 'Minimum diterima',
      slippage: 'Slippage maksimum',
      attached: 'GRAM terlampir',
      fee: 'Perkiraan biaya',
      cancel: 'Batal',
      approve: 'Tukar',
    },
    errors: {
      noRoute: 'Tidak ada rute untuk penukaran ini',
      noRouteOn: 'Tidak ada rute di {{dex}} untuk penukaran ini',
      locked: 'Buka kunci dompet dan selesaikan pengaturan untuk menukar',
      disconnected: 'Hubungkan ke TON untuk melanjutkan',
      quoteExpired: 'Dapatkan kuotasi baru',
      unavailable: 'Penukaran tidak dapat disiapkan. Coba lagi.',
      invalidRoute: 'Rute penukaran tidak dapat diverifikasi',
      balanceUnavailable: 'Saldo token ini tidak dapat dimuat',
      balanceLow: 'Saldo tidak cukup',
      cancelled: 'Penukaran dibatalkan',
      pending: 'Tunggu hingga transaksi dompet sebelumnya selesai',
      sendFailed: 'Penukaran tidak dapat dikirim',
    },
  },
  ko: {
    approval: {
      title: '스왑 확인',
      minimum: '최소 수령량',
      slippage: '최대 슬리피지',
      attached: '첨부된 GRAM',
      fee: '예상 수수료',
      cancel: '취소',
      approve: '스왑',
    },
    errors: {
      noRoute: '이 스왑에 사용할 수 있는 경로가 없습니다',
      noRouteOn: '{{dex}}에서 이 스왑에 사용할 수 있는 경로가 없습니다',
      locked: '지갑 잠금을 해제하고 설정을 완료한 뒤 스왑하세요',
      disconnected: '계속하려면 TON에 연결하세요',
      quoteExpired: '새 견적을 받아 주세요',
      unavailable: '스왑을 준비할 수 없습니다. 다시 시도하세요.',
      invalidRoute: '스왑 경로를 확인할 수 없습니다',
      balanceUnavailable: '이 토큰의 잔액을 불러올 수 없습니다',
      balanceLow: '잔액이 부족합니다',
      cancelled: '스왑이 취소되었습니다',
      pending: '이전 지갑 거래가 끝날 때까지 기다려 주세요',
      sendFailed: '스왑 요청을 전송할 수 없습니다',
    },
  },
  pt: {
    approval: {
      title: 'Confirmar troca',
      minimum: 'Mínimo a receber',
      slippage: 'Deslizamento máximo',
      attached: 'GRAM anexados',
      fee: 'Taxa estimada',
      cancel: 'Cancelar',
      approve: 'Trocar',
    },
    errors: {
      noRoute: 'Nenhuma rota disponível para esta troca',
      noRouteOn: 'Nenhuma rota disponível na {{dex}} para esta troca',
      locked: 'Desbloqueie a carteira e conclua a configuração para trocar',
      disconnected: 'Conecte-se à TON para continuar',
      quoteExpired: 'Obtenha uma nova cotação',
      unavailable: 'Não foi possível preparar a troca. Tente novamente.',
      invalidRoute: 'Não foi possível verificar a rota da troca',
      balanceUnavailable: 'Não foi possível carregar o saldo deste token',
      balanceLow: 'Saldo insuficiente',
      cancelled: 'Troca cancelada',
      pending: 'Aguarde a conclusão da transação anterior da carteira',
      sendFailed: 'Não foi possível enviar a troca',
    },
  },
  ru: {
    approval: {
      title: 'Подтвердить обмен',
      minimum: 'Минимум к получению',
      slippage: 'Максимальное проскальзывание',
      attached: 'Приложено GRAM',
      fee: 'Оценка комиссии',
      cancel: 'Отмена',
      approve: 'Обменять',
    },
    errors: {
      noRoute: 'Для этого обмена нет доступного маршрута',
      noRouteOn: 'Для этого обмена нет доступного маршрута на {{dex}}',
      locked: 'Разблокируйте кошелёк и завершите настройку',
      disconnected: 'Подключитесь к TON, чтобы продолжить',
      quoteExpired: 'Получите новую котировку',
      unavailable: 'Не удалось подготовить обмен. Попробуйте ещё раз.',
      invalidRoute: 'Не удалось проверить маршрут обмена',
      balanceUnavailable: 'Не удалось загрузить баланс токена',
      balanceLow: 'Недостаточно средств',
      cancelled: 'Обмен отменён',
      pending: 'Дождитесь завершения предыдущей транзакции кошелька',
      sendFailed: 'Не удалось отправить обмен',
    },
  },
  th: {
    approval: {
      title: 'ยืนยันการแลกเปลี่ยน',
      minimum: 'จำนวนขั้นต่ำที่จะได้รับ',
      slippage: 'สลิปเพจสูงสุด',
      attached: 'GRAM ที่แนบ',
      fee: 'ค่าธรรมเนียมโดยประมาณ',
      cancel: 'ยกเลิก',
      approve: 'แลกเปลี่ยน',
    },
    errors: {
      noRoute: 'ไม่มีเส้นทางสำหรับการแลกเปลี่ยนนี้',
      noRouteOn: 'ไม่มีเส้นทางบน {{dex}} สำหรับการแลกเปลี่ยนนี้',
      locked: 'ปลดล็อกกระเป๋าเงินและตั้งค่าให้เสร็จก่อนแลกเปลี่ยน',
      disconnected: 'เชื่อมต่อ TON เพื่อดำเนินการต่อ',
      quoteExpired: 'ขอราคาใหม่',
      unavailable: 'เตรียมการแลกเปลี่ยนไม่สำเร็จ โปรดลองอีกครั้ง',
      invalidRoute: 'ไม่สามารถตรวจสอบเส้นทางแลกเปลี่ยนได้',
      balanceUnavailable: 'ไม่สามารถโหลดยอดคงเหลือของโทเคนนี้ได้',
      balanceLow: 'ยอดคงเหลือไม่เพียงพอ',
      cancelled: 'ยกเลิกการแลกเปลี่ยนแล้ว',
      pending: 'รอให้ธุรกรรมก่อนหน้าของกระเป๋าเงินเสร็จสิ้น',
      sendFailed: 'ส่งคำขอแลกเปลี่ยนไม่สำเร็จ',
    },
  },
  zh: {
    approval: {
      title: '确认兑换',
      minimum: '最少收到',
      slippage: '最大滑点',
      attached: '随交易附加的 GRAM',
      fee: '预估手续费',
      cancel: '取消',
      approve: '兑换',
    },
    errors: {
      noRoute: '此兑换没有可用路线',
      noRouteOn: '{{dex}} 上没有可用的兑换路线',
      locked: '请解锁钱包并完成设置后再兑换',
      disconnected: '请连接 TON 后继续',
      quoteExpired: '请重新获取报价',
      unavailable: '无法准备兑换，请重试。',
      invalidRoute: '无法验证兑换路线',
      balanceUnavailable: '无法读取此代币的余额',
      balanceLow: '余额不足',
      cancelled: '兑换已取消',
      pending: '请等待钱包中的上一笔交易完成',
      sendFailed: '无法发送兑换请求',
    },
  },
}

export function getSwapSystemMessages(language: string) {
  const locale = Object.hasOwn(messages, language) ? language : 'en'
  return { locale, ...messages[locale] }
}
