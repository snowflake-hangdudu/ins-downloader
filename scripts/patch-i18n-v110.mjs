import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packs = {
  'zh-TW': {
    stopScan: '停止',
    startDiscover: '開始掃描',
    scanDiscovering: '正在發現…',
    scanResolving: '正在解析…',
    scanStopped: '已停止',
    discoveredResolved: '已發現 {discovered} · 已解析 {resolved}',
    onlyDiscoveredNote: '僅統計已發現內容',
    resolveDiscovered: '解析已發現',
    filterAll: '全部類型',
    filterDownloadAll: '全部下載狀態',
    filterNotDownloaded: '未下載',
    filterPartialDownload: '部分下載',
    filterDownloaded: '已下載',
    filterResolveAll: '全部解析狀態',
    filterPendingResolve: '待解析',
    filterReadyResolve: '可下載',
    filterFailedResolve: '解析失敗',
    searchPosts: '搜尋標題 / shortcode',
    invertSelection: '反選',
    hiddenSelectedCount: '另有 {count} 項已選但目前篩選未顯示',
    filteredSelectedCount: '已發現 {discovered} · 篩選 {filtered} · 已選 {selected}',
    batchResultSummary: '入佇列 {added} · 重複 {duplicate} · 無效 {invalid} · 跳過 {skipped}'
  },
  ja: {
    stopScan: '停止',
    startDiscover: 'スキャン開始',
    scanDiscovering: '検出中…',
    scanResolving: '解析中…',
    scanStopped: '停止しました',
    discoveredResolved: '検出 {discovered} · 解析 {resolved}',
    onlyDiscoveredNote: '検出済みのみ集計',
    resolveDiscovered: '検出分を解析',
    filterAll: 'すべての種類',
    filterDownloadAll: 'すべての保存状態',
    filterNotDownloaded: '未保存',
    filterPartialDownload: '一部保存',
    filterDownloaded: '保存済み',
    filterResolveAll: 'すべての解析状態',
    filterPendingResolve: '未解析',
    filterReadyResolve: 'ダウンロード可',
    filterFailedResolve: '解析失敗',
    searchPosts: 'タイトル / shortcode を検索',
    invertSelection: '選択を反転',
    hiddenSelectedCount: 'フィルタで非表示の選択が {count} 件',
    filteredSelectedCount: '検出 {discovered} · 絞り込み {filtered} · 選択 {selected}',
    batchResultSummary: '追加 {added} · 重複 {duplicate} · 無効 {invalid} · スキップ {skipped}'
  },
  ko: {
    stopScan: '중지',
    startDiscover: '스캔 시작',
    scanDiscovering: '발견 중…',
    scanResolving: '해석 중…',
    scanStopped: '중지됨',
    discoveredResolved: '발견 {discovered} · 해석 {resolved}',
    onlyDiscoveredNote: '발견된 항목만 집계',
    resolveDiscovered: '발견된 항목 해석',
    filterAll: '모든 유형',
    filterDownloadAll: '모든 다운로드 상태',
    filterNotDownloaded: '미다운로드',
    filterPartialDownload: '부분 다운로드',
    filterDownloaded: '다운로드됨',
    filterResolveAll: '모든 해석 상태',
    filterPendingResolve: '대기 중',
    filterReadyResolve: '다운로드 가능',
    filterFailedResolve: '해석 실패',
    searchPosts: '제목 / shortcode 검색',
    invertSelection: '선택 반전',
    hiddenSelectedCount: '필터로 숨겨진 선택 {count}개',
    filteredSelectedCount: '발견 {discovered} · 필터 {filtered} · 선택 {selected}',
    batchResultSummary: '대기열 {added} · 중복 {duplicate} · 무효 {invalid} · 건너뜀 {skipped}'
  },
  es: {
    stopScan: 'Detener',
    startDiscover: 'Iniciar escaneo',
    scanDiscovering: 'Detectando…',
    scanResolving: 'Resolviendo…',
    scanStopped: 'Detenido',
    discoveredResolved: 'Encontrados {discovered} · Resueltos {resolved}',
    onlyDiscoveredNote: 'Solo cuenta elementos descubiertos',
    resolveDiscovered: 'Resolver descubiertos',
    filterAll: 'Todos los tipos',
    filterDownloadAll: 'Todos los estados de descarga',
    filterNotDownloaded: 'No descargado',
    filterPartialDownload: 'Parcialmente descargado',
    filterDownloaded: 'Descargado',
    filterResolveAll: 'Todos los estados de resolución',
    filterPendingResolve: 'Pendiente',
    filterReadyResolve: 'Listo',
    filterFailedResolve: 'Error al resolver',
    searchPosts: 'Buscar título / shortcode',
    invertSelection: 'Invertir',
    hiddenSelectedCount: '{count} seleccionados ocultos por filtros',
    filteredSelectedCount: 'Encontrados {discovered} · Filtrados {filtered} · Seleccionados {selected}',
    batchResultSummary: 'En cola {added} · Duplicados {duplicate} · Inválidos {invalid} · Omitidos {skipped}'
  },
  fr: {
    stopScan: 'Arrêter',
    startDiscover: 'Démarrer le scan',
    scanDiscovering: 'Découverte…',
    scanResolving: 'Analyse…',
    scanStopped: 'Arrêté',
    discoveredResolved: 'Trouvés {discovered} · Analysés {resolved}',
    onlyDiscoveredNote: 'Compte uniquement les éléments découverts',
    resolveDiscovered: 'Analyser les découverts',
    filterAll: 'Tous les types',
    filterDownloadAll: 'Tous les états de téléchargement',
    filterNotDownloaded: 'Non téléchargé',
    filterPartialDownload: 'Partiellement téléchargé',
    filterDownloaded: 'Téléchargé',
    filterResolveAll: 'Tous les états d’analyse',
    filterPendingResolve: 'En attente',
    filterReadyResolve: 'Prêt',
    filterFailedResolve: 'Échec d’analyse',
    searchPosts: 'Rechercher titre / shortcode',
    invertSelection: 'Inverser',
    hiddenSelectedCount: '{count} sélection(s) masquée(s) par les filtres',
    filteredSelectedCount: 'Trouvés {discovered} · Filtrés {filtered} · Sélectionnés {selected}',
    batchResultSummary: 'Ajoutés {added} · Doublons {duplicate} · Invalides {invalid} · Ignorés {skipped}'
  },
  'pt-BR': {
    stopScan: 'Parar',
    startDiscover: 'Iniciar verificação',
    scanDiscovering: 'Descobrindo…',
    scanResolving: 'Analisando…',
    scanStopped: 'Parado',
    discoveredResolved: 'Encontrados {discovered} · Analisados {resolved}',
    onlyDiscoveredNote: 'Conta apenas itens descobertos',
    resolveDiscovered: 'Analisar descobertos',
    filterAll: 'Todos os tipos',
    filterDownloadAll: 'Todos os estados de download',
    filterNotDownloaded: 'Não baixado',
    filterPartialDownload: 'Parcialmente baixado',
    filterDownloaded: 'Baixado',
    filterResolveAll: 'Todos os estados de análise',
    filterPendingResolve: 'Pendente',
    filterReadyResolve: 'Pronto',
    filterFailedResolve: 'Falha na análise',
    searchPosts: 'Pesquisar título / shortcode',
    invertSelection: 'Inverter',
    hiddenSelectedCount: '{count} selecionados ocultos pelos filtros',
    filteredSelectedCount: 'Encontrados {discovered} · Filtrados {filtered} · Selecionados {selected}',
    batchResultSummary: 'Na fila {added} · Duplicados {duplicate} · Inválidos {invalid} · Ignorados {skipped}'
  },
  de: {
    stopScan: 'Stopp',
    startDiscover: 'Scan starten',
    scanDiscovering: 'Wird erkannt…',
    scanResolving: 'Wird aufgelöst…',
    scanStopped: 'Gestoppt',
    discoveredResolved: 'Gefunden {discovered} · Aufgelöst {resolved}',
    onlyDiscoveredNote: 'Zählt nur gefundene Elemente',
    resolveDiscovered: 'Gefundene auflösen',
    filterAll: 'Alle Typen',
    filterDownloadAll: 'Alle Download-Status',
    filterNotDownloaded: 'Nicht heruntergeladen',
    filterPartialDownload: 'Teilweise heruntergeladen',
    filterDownloaded: 'Heruntergeladen',
    filterResolveAll: 'Alle Auflösungsstatus',
    filterPendingResolve: 'Ausstehend',
    filterReadyResolve: 'Bereit',
    filterFailedResolve: 'Auflösung fehlgeschlagen',
    searchPosts: 'Titel / Shortcode suchen',
    invertSelection: 'Umkehren',
    hiddenSelectedCount: '{count} Auswahl(en) durch Filter ausgeblendet',
    filteredSelectedCount: 'Gefunden {discovered} · Gefiltert {filtered} · Ausgewählt {selected}',
    batchResultSummary: 'Eingereiht {added} · Duplikate {duplicate} · Ungültig {invalid} · Übersprungen {skipped}'
  },
  ru: {
    stopScan: 'Стоп',
    startDiscover: 'Начать сканирование',
    scanDiscovering: 'Обнаружение…',
    scanResolving: 'Разбор…',
    scanStopped: 'Остановлено',
    discoveredResolved: 'Найдено {discovered} · Разобрано {resolved}',
    onlyDiscoveredNote: 'Учитываются только найденные',
    resolveDiscovered: 'Разобрать найденные',
    filterAll: 'Все типы',
    filterDownloadAll: 'Все статусы загрузки',
    filterNotDownloaded: 'Не загружено',
    filterPartialDownload: 'Частично загружено',
    filterDownloaded: 'Загружено',
    filterResolveAll: 'Все статусы разбора',
    filterPendingResolve: 'Ожидает',
    filterReadyResolve: 'Готово',
    filterFailedResolve: 'Ошибка разбора',
    searchPosts: 'Поиск названия / shortcode',
    invertSelection: 'Инвертировать',
    hiddenSelectedCount: 'Скрыто фильтром выбранных: {count}',
    filteredSelectedCount: 'Найдено {discovered} · Отфильтровано {filtered} · Выбрано {selected}',
    batchResultSummary: 'В очереди {added} · Дубли {duplicate} · Недействительные {invalid} · Пропущено {skipped}'
  }
};

const markers = {
  'zh-TW': '請求過於頻繁，已停止本批下載。請稍後再試。',
  ja: 'リクエストが多すぎます。このバッチを停止しました。しばらくしてから再試行してください。',
  ko: '요청이 너무 많습니다. 이 배치를 중지했습니다. 나중에 다시 시도하세요.',
  es: 'Demasiadas solicitudes. Se detuvo este lote. Inténtalo más tarde.',
  fr: 'Trop de requêtes. Ce lot a été arrêté. Réessayez plus tard.',
  'pt-BR': 'Muitas solicitações. Este lote foi interrompido. Tente novamente mais tarde.',
  de: 'Zu viele Anfragen. Dieser Stapel wurde gestoppt. Versuche es später erneut.',
  ru: 'Слишком много запросов. Этот пакет остановлен. Попробуйте позже.'
};

let i18n = readFileSync(join(root, 'shared', 'i18n.js'), 'utf8');
for (const [lang, text] of Object.entries(markers)) {
  const needle = `"failRateLimited": ${JSON.stringify(text)}`;
  const idx = i18n.indexOf(needle);
  if (idx < 0) throw new Error('marker missing for ' + lang + ': ' + text);
  const after = i18n.slice(idx, idx + 80);
  if (after.includes('"stopScan"')) continue;
  const indent = lang === 'ru' ? '  ' : '          ';
  const insert = Object.entries(packs[lang])
    .map(([key, value]) => `${indent}"${key}": ${JSON.stringify(value)}`)
    .join(',\n');
  i18n = i18n.slice(0, idx + needle.length) + ',\n' + insert + i18n.slice(idx + needle.length);
}
writeFileSync(join(root, 'shared', 'i18n.js'), i18n);

const extraPath = join(root, 'scripts', 'i18n-extra-packs.json');
const extra = JSON.parse(readFileSync(extraPath, 'utf8'));
for (const [lang, pack] of Object.entries(packs)) {
  if (lang === 'ru') continue;
  extra[lang] = { ...extra[lang], ...pack };
}
writeFileSync(extraPath, JSON.stringify(extra, null, 2) + '\n');
console.log('patched i18n packs');
