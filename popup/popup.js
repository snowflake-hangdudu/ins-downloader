const EXT = typeof browser !== 'undefined' ? browser : chrome;
const VERSION = EXT.runtime.getManifest().version;
const CONFIG = globalThis.DOWNLOADER_POPUP_CONFIG || {};
const $ = (id) => document.getElementById(id);

const copy = {
  en: { title: 'Instagram Downloader', statusInstagram: 'Instagram download guide', statusOther: 'Open Instagram first', heading: 'Download from Instagram', leadInstagram: 'Download from home feed posts, content pages, or creator profiles.', leadOther: 'Download entries appear on Instagram content pages, creator profiles, or beside feed posts.', stepOpen: 'Browse home feed posts, or open a post, Reel, Story, or profile', stepEntry: 'Click Download beside a feed post, or the floating entry on a detail page', stepDownload: 'Choose items in Current content or Creator, then download', note: 'Home feed posts support individual downloads. Feed ads are hidden by default; turn this off in Settings. Detail pages and profiles have a persistent entry.', open: 'Open Instagram', faq: 'FAQ', privacy: 'Privacy', help: 'Help links', steps: 'Download steps', disclaimer: 'For personal learning only. Follow Instagram’s terms.' },
  'zh-CN': { title: 'Instagram 下载助手', statusInstagram: 'Instagram 下载步骤', statusOther: '请先打开 Instagram', heading: '在 Instagram 页面下载内容', leadInstagram: '首页帖子、内容详情和创作者主页均可下载。', leadOther: '下载入口会显示在 Instagram 内容页、创作者主页或信息流帖子旁。', stepOpen: '浏览首页帖子，或打开帖子详情、Reel、Story、创作者主页', stepEntry: '首页点击帖子右侧“下载”；详情页点击悬浮入口', stepDownload: '在“当前内容”或“创作者”中选择并下载', note: '首页支持逐帖下载。默认隐藏首页广告，可在设置中关闭；详情页和创作者主页提供常驻入口。', open: '打开 Instagram', faq: '常见问题', privacy: '隐私政策', help: '帮助链接', steps: '下载步骤', disclaimer: '仅供个人学习 · 请遵守 Instagram 使用条款' },
  'zh-TW': { title: 'Instagram 下載助手', statusInstagram: 'Instagram 下載步驟', statusOther: '請先開啟 Instagram', heading: '在 Instagram 頁面下載內容', leadInstagram: '首頁貼文、內容詳情和創作者主頁均可下載。', leadOther: '下載入口會顯示在 Instagram 內容頁、創作者主頁或動態貼文旁。', stepOpen: '瀏覽首頁貼文，或開啟貼文詳情、Reel、Story、創作者主頁', stepEntry: '首頁點選貼文右側「下載」；詳情頁點選浮動入口', stepDownload: '在「目前內容」或「創作者」中選擇並下載', note: '首頁支援逐則貼文下載。預設隱藏首頁廣告，可在設定中關閉；詳情頁和創作者主頁提供固定入口。', open: '開啟 Instagram', faq: '常見問題', privacy: '隱私權政策', help: '說明連結', steps: '下載步驟', disclaimer: '僅供個人學習 · 請遵守 Instagram 使用條款' },
  ja: { title: 'Instagram ダウンローダー', statusInstagram: 'Instagram ダウンロードガイド', statusOther: '先に Instagram を開いてください', heading: 'Instagram からダウンロード', leadInstagram: 'ホームフィードの投稿、コンテンツページ、クリエイタープロフィールからダウンロードできます。', leadOther: 'ダウンロードの入口は、Instagram のコンテンツページ、クリエイタープロフィール、またはフィード投稿の横に表示されます。', stepOpen: 'ホームフィードを閲覧するか、投稿、Reel、Story、プロフィールを開きます', stepEntry: 'フィード投稿の横にある「ダウンロード」または詳細ページのフローティング入口を選びます', stepDownload: '「現在のコンテンツ」または「クリエイター」で項目を選択してダウンロードします', note: 'ホームフィードでは投稿ごとにダウンロードできます。フィード広告は初期設定で非表示です。設定から変更できます。詳細ページとプロフィールには常設の入口があります。', open: 'Instagram を開く', faq: 'よくある質問', privacy: 'プライバシーポリシー', help: 'ヘルプリンク', steps: 'ダウンロード手順', disclaimer: '個人学習目的のみ · Instagram の利用規約を守ってください' },
  ko: { title: 'Instagram 다운로드 도우미', statusInstagram: 'Instagram 다운로드 안내', statusOther: '먼저 Instagram을 열어 주세요', heading: 'Instagram에서 다운로드', leadInstagram: '홈 피드 게시물, 콘텐츠 페이지 또는 크리에이터 프로필에서 다운로드할 수 있습니다.', leadOther: '다운로드 버튼은 Instagram 콘텐츠 페이지, 크리에이터 프로필 또는 피드 게시물 옆에 표시됩니다.', stepOpen: '홈 피드를 보거나 게시물, Reel, Story 또는 프로필을 엽니다', stepEntry: '피드 게시물 옆의 “다운로드” 또는 상세 페이지의 플로팅 버튼을 누릅니다', stepDownload: '“현재 콘텐츠” 또는 “크리에이터”에서 항목을 선택해 다운로드합니다', note: '홈 피드에서는 게시물별로 다운로드할 수 있습니다. 피드 광고는 기본으로 숨겨지며 설정에서 변경할 수 있습니다. 상세 페이지와 프로필에는 고정된 버튼이 표시됩니다.', open: 'Instagram 열기', faq: '자주 묻는 질문', privacy: '개인정보 처리방침', help: '도움말 링크', steps: '다운로드 단계', disclaimer: '개인 학습용으로만 사용 · Instagram 이용 약관을 준수하세요' },
  es: { title: 'Descargador de Instagram', statusInstagram: 'Guía de descarga de Instagram', statusOther: 'Abre Instagram primero', heading: 'Descarga desde Instagram', leadInstagram: 'Descarga publicaciones del inicio, páginas de contenido o perfiles de creadores.', leadOther: 'Las opciones de descarga aparecen en las páginas de contenido de Instagram, los perfiles de creadores o junto a las publicaciones del feed.', stepOpen: 'Explora las publicaciones del inicio o abre una publicación, Reel, Story o perfil', stepEntry: 'Pulsa «Descargar» junto a una publicación del feed o el acceso flotante en una página de detalle', stepDownload: 'Elige elementos en «Contenido actual» o «Creador» y descárgalos', note: 'Las publicaciones del inicio permiten descargas individuales. Los anuncios del feed se ocultan de forma predeterminada y puedes cambiarlo en Ajustes. Las páginas de detalle y los perfiles tienen un acceso permanente.', open: 'Abrir Instagram', faq: 'Preguntas frecuentes', privacy: 'Política de privacidad', help: 'Enlaces de ayuda', steps: 'Pasos de descarga', disclaimer: 'Solo para aprendizaje personal · Respeta los términos de Instagram.' },
  fr: { title: 'Téléchargeur Instagram', statusInstagram: 'Guide de téléchargement Instagram', statusOther: 'Ouvrez Instagram d’abord', heading: 'Télécharger depuis Instagram', leadInstagram: 'Téléchargez des publications du fil, des pages de contenu ou des profils de créateurs.', leadOther: 'Les accès de téléchargement apparaissent sur les pages de contenu Instagram, les profils de créateurs ou à côté des publications du fil.', stepOpen: 'Parcourez le fil d’accueil ou ouvrez une publication, un Reel, une Story ou un profil', stepEntry: 'Cliquez sur « Télécharger » près d’une publication du fil ou sur l’accès flottant d’une page de détail', stepDownload: 'Choisissez les éléments dans « Contenu actuel » ou « Créateur », puis téléchargez-les', note: 'Les publications du fil peuvent être téléchargées séparément. Les publicités du fil sont masquées par défaut et ce réglage peut être modifié dans les paramètres. Les pages de détail et les profils ont un accès permanent.', open: 'Ouvrir Instagram', faq: 'FAQ', privacy: 'Politique de confidentialité', help: 'Liens d’aide', steps: 'Étapes de téléchargement', disclaimer: 'Usage personnel et éducatif uniquement · Respectez les conditions d’Instagram.' },
  'pt-BR': { title: 'Baixador do Instagram', statusInstagram: 'Guia de download do Instagram', statusOther: 'Abra o Instagram primeiro', heading: 'Baixe do Instagram', leadInstagram: 'Baixe posts do feed inicial, páginas de conteúdo ou perfis de criadores.', leadOther: 'Os acessos de download aparecem nas páginas de conteúdo do Instagram, nos perfis de criadores ou ao lado dos posts do feed.', stepOpen: 'Navegue pelos posts do feed inicial ou abra um post, Reel, Story ou perfil', stepEntry: 'Clique em «Baixar» ao lado de um post do feed ou no acesso flutuante de uma página de detalhes', stepDownload: 'Escolha itens em «Conteúdo atual» ou «Criador» e baixe-os', note: 'Os posts do feed inicial permitem downloads individuais. Os anúncios do feed ficam ocultos por padrão e podem ser ativados nas Configurações. Páginas de detalhes e perfis têm um acesso permanente.', open: 'Abrir Instagram', faq: 'Perguntas frequentes', privacy: 'Política de privacidade', help: 'Links de ajuda', steps: 'Etapas de download', disclaimer: 'Somente para aprendizado pessoal · Siga os termos do Instagram.' },
  de: { title: 'Instagram Downloader', statusInstagram: 'Instagram-Download-Anleitung', statusOther: 'Öffne zuerst Instagram', heading: 'Von Instagram herunterladen', leadInstagram: 'Lade Beiträge aus dem Start-Feed, Inhaltsseiten oder Erstellerprofilen herunter.', leadOther: 'Download-Einstiege erscheinen auf Instagram-Inhaltsseiten, Erstellerprofilen oder neben Beiträgen im Feed.', stepOpen: 'Durchsuche Beiträge im Start-Feed oder öffne einen Beitrag, ein Reel, eine Story oder ein Profil', stepEntry: 'Klicke neben einem Feed-Beitrag auf „Herunterladen“ oder auf den schwebenden Einstieg einer Detailseite', stepDownload: 'Wähle Elemente unter „Aktueller Inhalt“ oder „Ersteller“ aus und lade sie herunter', note: 'Beiträge im Start-Feed können einzeln heruntergeladen werden. Feed-Werbung ist standardmäßig ausgeblendet und kann in den Einstellungen aktiviert werden. Detailseiten und Profile haben einen dauerhaften Einstieg.', open: 'Instagram öffnen', faq: 'Häufige Fragen', privacy: 'Datenschutzerklärung', help: 'Hilfe-Links', steps: 'Download-Schritte', disclaimer: 'Nur für persönliches Lernen · Beachte die Nutzungsbedingungen von Instagram.' }
};

copy.ru = { title: 'Загрузчик Instagram', statusInstagram: 'Как скачивать из Instagram', statusOther: 'Сначала откройте Instagram', heading: 'Скачивайте из Instagram', leadInstagram: 'Скачивайте публикации из ленты, со страниц контента и профилей авторов.', leadOther: 'Кнопка загрузки появляется на страницах публикаций и авторов, а также рядом с публикациями в ленте.', stepOpen: 'Просмотрите ленту или откройте публикацию, Reel, Story или профиль', stepEntry: 'Нажмите «Скачать» рядом с публикацией или плавающую кнопку на странице', stepDownload: 'Выберите материалы во вкладке «Текущий материал» или «Автор» и скачайте', note: 'Публикации в ленте скачиваются по отдельности. Реклама в ленте скрыта по умолчанию; это можно изменить в настройках.', open: 'Открыть Instagram', faq: 'Вопросы и ответы', privacy: 'Конфиденциальность', help: 'Помощь', steps: 'Как скачать', disclaimer: 'Только для личного изучения. Соблюдайте условия Instagram.' };

const actionCopy = {
  en: ['Open download panel', 'Checking this page…', 'This page needs a refresh to load the extension. Then open a post or Reel and try again.', 'Refresh Instagram', 'Opening…', 'How to download', 'Files go to your browser’s download folder, inside a folder named after the post. Change naming in Settings.', 'Ready. Open the panel to select photos or videos. On the home feed, choose a post first.', 'Open workbench'],
  'zh-CN': ['打开下载面板', '正在连接当前页面…', '当前页面尚未加载插件。刷新后，打开一条帖子或 Reel 再试。', '刷新 Instagram 页面', '正在打开…', '使用方法与支持范围', '文件保存在浏览器下载目录下，以帖子标题建立文件夹。文件名可在设置中修改。', '插件已就绪。打开面板选择图片或视频；首页请先选择一条帖子。', '打开管理工作台'],
  'zh-TW': ['開啟下載面板', '正在連接目前頁面…', '目前頁面尚未載入擴充功能。重新整理後，開啟貼文或 Reel 再試。', '重新整理 Instagram', '正在開啟…', '使用方法與支援範圍', '檔案儲存在瀏覽器下載目錄，以貼文標題建立資料夾。檔名可在設定修改。', '擴充功能已就緒。開啟面板選擇圖片或影片；首頁請先選擇一則貼文。', '開啟管理工作台'],
  ja: ['ダウンロードパネルを開く', 'ページに接続中…', '拡張機能を読み込むにはページを更新してください。その後、投稿や Reel を開いてください。', 'Instagram を更新', '開いています…', '使い方と対応内容', 'ファイルはブラウザーのダウンロード先の投稿タイトルのフォルダーに保存されます。名前は設定で変更できます。', '準備完了。パネルで写真や動画を選択します。ホームでは先に投稿を選んでください。', 'ワークベンチを開く'],
  ko: ['다운로드 패널 열기', '페이지 연결 중…', '확장 프로그램을 불러오려면 페이지를 새로고침한 후 게시물이나 Reel을 열어 주세요.', 'Instagram 새로고침', '여는 중…', '사용 방법 및 지원 범위', '파일은 브라우저 다운로드 폴더의 게시물 제목 폴더에 저장됩니다. 이름은 설정에서 변경할 수 있습니다.', '준비되었습니다. 패널에서 사진이나 동영상을 선택하세요. 홈에서는 먼저 게시물을 선택하세요.', '워크벤치 열기'],
  es: ['Abrir panel de descarga', 'Conectando con la página…', 'Actualiza la página para cargar la extensión. Después abre una publicación o Reel.', 'Actualizar Instagram', 'Abriendo…', 'Cómo descargar', 'Los archivos van a la carpeta de descargas del navegador, en una carpeta con el título de la publicación. Cambia los nombres en Ajustes.', 'Listo. Abre el panel para elegir fotos o vídeos. En el inicio, elige primero una publicación.', 'Abrir workbench'],
  fr: ['Ouvrir le panneau', 'Connexion à la page…', 'Actualisez la page pour charger l’extension, puis ouvrez une publication ou un Reel.', 'Actualiser Instagram', 'Ouverture…', 'Comment télécharger', 'Les fichiers sont enregistrés dans les téléchargements du navigateur, dans un dossier portant le titre de la publication. Modifiez les noms dans les paramètres.', 'Prêt. Ouvrez le panneau pour choisir des photos ou vidéos. Dans le fil, choisissez d’abord une publication.', 'Ouvrir le workbench'],
  pt: ['Abrir painel de download', 'Conectando à página…', 'Atualize a página para carregar a extensão. Depois abra uma publicação ou Reel.', 'Atualizar Instagram', 'Abrindo…', 'Como baixar', 'Os arquivos vão para os downloads do navegador, em uma pasta com o título da publicação. Altere os nomes nas configurações.', 'Pronto. Abra o painel para escolher fotos ou vídeos. No início, escolha primeiro uma publicação.', 'Abrir workbench'],
  de: ['Download-Panel öffnen', 'Verbindung zur Seite…', 'Aktualisieren Sie die Seite, um die Erweiterung zu laden. Öffnen Sie danach einen Beitrag oder ein Reel.', 'Instagram aktualisieren', 'Wird geöffnet…', 'So laden Sie herunter', 'Dateien landen im Download-Ordner des Browsers in einem Ordner mit dem Beitragstitel. Namen lassen sich in den Einstellungen ändern.', 'Bereit. Wählen Sie Fotos oder Videos im Panel. Wählen Sie im Feed zuerst einen Beitrag.', 'Workbench öffnen']
};
actionCopy['pt-BR'] = actionCopy.pt;
actionCopy.ru = ['Открыть панель загрузки', 'Подключение к странице…', 'Обновите страницу, затем откройте публикацию или Reel.', 'Обновить Instagram', 'Открытие…', 'Как скачать', 'Файлы сохраняются в папку загрузок браузера.', 'Готово. Откройте панель и выберите фото или видео. В ленте сначала выберите публикацию.', 'Открыть workbench'];
let targetTab = null, needsRefresh = false, checking = false, opening = false;
function actionText() {
  const i18n = globalThis.DownloaderKit?.i18n;
  const text = [...(actionCopy[i18n?.language?.()] || actionCopy.en)];
  text[6] = i18n?.t?.('downloadLocationHint') || text[6];
  return text;
}
function isInstagramUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && /(^|\.)instagram\.com$/i.test(url.hostname); } catch (_) { return false; }
}
function setText(id, value) { const element = $(id); if (element) element.textContent = value; }

function renderLanguage(onInstagram) {
  const requestedLanguage = globalThis.DownloaderKit?.i18n?.language?.();
  const language = Object.hasOwn(copy, requestedLanguage) ? requestedLanguage : 'en';
  const text = copy[language];
  document.documentElement.lang = language;
  setText('app-title', text.title); setText('guide-title', text.heading); setText('step-open', text.stepOpen); setText('step-entry', text.stepEntry); setText('step-download', text.stepDownload); setText('detail-note', text.note); setText('btn-go-site', text.open); setText('disclaimer', text.disclaimer); setText('app-version', 'v' + VERSION);
  document.querySelector('.popup-footer-links')?.setAttribute('aria-label', text.help);
  document.querySelector('.popup-steps')?.setAttribute('aria-label', text.steps);
  const links = document.querySelectorAll('.popup-footer-link');
  if (links[0]) links[0].textContent = text.faq;
  if (links[1]) links[1].textContent = text.privacy;
  setText('page-status', onInstagram ? text.statusInstagram : text.statusOther);
  setText('guide-lead', onInstagram ? text.leadInstagram : text.leadOther);
  $('btn-go-site').hidden = onInstagram;
  const action = actionText();
  $('btn-open-panel').hidden = !onInstagram;
  $('btn-open-panel').disabled = checking || opening || needsRefresh;
  setText('btn-open-panel', opening ? action[4] : action[0]);
  $('btn-refresh-page').hidden = !onInstagram || !needsRefresh;
  setText('btn-refresh-page', action[3]);
  setText('guide-more', action[5]);
  setText('save-location', action[6]);
  setText('action-status', !onInstagram ? '' : checking ? action[1] : needsRefresh ? action[2] : action[7]);
  setText('btn-open-workbench', action[8] || 'Open workbench');
}

async function pageMessage(type) {
  const current = await EXT.tabs.get(targetTab.id);
  targetTab = current;
  if (!isInstagramUrl(current.url)) throw new Error('Page changed');
  return DownloaderKit.runtime.invoke(EXT.tabs.sendMessage, EXT.tabs, [targetTab.id, { type }]);
}

$('btn-open-panel').onclick = async () => {
  if (opening || checking || needsRefresh || !targetTab) return;
  opening = true; renderLanguage(true);
  try {
    const result = await pageMessage('INSTAGRAM_DL_OPEN_PANEL');
    if (!result?.ok) throw new Error('Panel unavailable');
    window.close();
  } catch (_) { needsRefresh = true; }
  finally { opening = false; renderLanguage(isInstagramUrl(targetTab?.url)); }
};
$('btn-open-workbench').onclick = async () => {
  try {
    const result = await DownloaderKit.runtime.sendMessage({ type: 'INSTAGRAM_DL_OPEN_WORKBENCH' }, EXT);
    if (result?.ok === false) throw new Error(result.error || 'Workbench unavailable');
    window.close();
  } catch (_) {
    try {
      await EXT.tabs.create({ url: EXT.runtime.getURL('workbench/index.html') });
      window.close();
    } catch (error) {
      console.warn('[instagram-popup] open workbench failed', error);
    }
  }
};
$('btn-refresh-page').onclick = async () => {
  if (!targetTab || checking) return;
  checking = true; $('btn-refresh-page').disabled = true; renderLanguage(true);
  try {
    const current = await EXT.tabs.get(targetTab.id);
    targetTab = current;
    if (!isInstagramUrl(current.url)) { renderLanguage(false); return; }
    await EXT.tabs.reload(targetTab.id);
    window.close();
  } catch (_) { needsRefresh = true; }
  finally { checking = false; $('btn-refresh-page').disabled = false; renderLanguage(isInstagramUrl(targetTab?.url)); }
};

async function init() {
  const themeController = globalThis.DownloaderKit?.theme?.createController({ storageKey: CONFIG.themeKey, fallbackTheme: CONFIG.theme, initialTheme: CONFIG.initialTheme });
  themeController?.attach(document.body);
  try { await globalThis.DownloaderKit?.i18n?.ready; } catch (_) {}
  let tab;
  try { [tab] = await EXT.tabs.query({ active: true, currentWindow: true }); } catch (_) {}
  const onInstagram = isInstagramUrl(tab?.url);
  targetTab = tab;
  checking = onInstagram;
  renderLanguage(onInstagram);
  if (onInstagram) {
    try {
      const result = await pageMessage('INSTAGRAM_DL_GET_INFO');
      needsRefresh = !result?.ok;
    } catch (_) { needsRefresh = true; }
    checking = false;
    renderLanguage(isInstagramUrl(targetTab?.url));
  }
  globalThis.DownloaderKit?.i18n?.onChange?.(() => renderLanguage(isInstagramUrl(targetTab?.url)));
}
init();
