/**
 * Inject zh-TW/ja/ko/es/fr/pt-BR/de into shared/i18n.js.
 * Store _locales stay en + zh_CN only. Run: node scripts/gen-i18n-langs.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const path = join(root, 'shared', 'i18n.js');
const extraPath = join(root, 'scripts', 'i18n-extra-packs.json');

const LANG_NAMES = Object.freeze({
  chinese: '简体中文',
  english: 'English'
});
const EXTRA_LANGS = ['zh-TW', 'ja', 'ko', 'es', 'fr', 'pt-BR', 'de'];
const PLACEHOLDER = /\{[a-zA-Z]+\}/g;

const traditionalPhrases = [
  ['准备就绪', '準備就緒'], ['常见问题', '常見問題'], ['文件名', '檔名'], ['视频', '影片'], ['列表下载', '清單下載'], ['列表', '清單'],
  ['帮助链接', '說明連結'], ['远程文案', '遠端文案'], ['内置预设值', '內建預設值'],
  ['字段须写成', '欄位須寫成'], ['路径或非法', '路徑或非法'], ['置顶说明', '置頂說明'],
  ['已知问题', '已知問題'], ['开发计划', '開發計畫'], ['计划中', '計畫中'],
  ['无效清理范围', '無效清理範圍'], ['仅供参考', '僅供參考'], ['调试日志', '偵錯日誌'],
  ['扫描异常', '掃描異常'], ['检测到', '偵測到'], ['放弃未完成', '放棄未完成'],
  ['外观设定', '外觀設定'], ['外观設定', '外觀設定'], ['给个好评呗', '給個好評唄'],
  ['用着顺手', '用著順手'], ['弹窗', '彈窗'], ['刚刚', '剛剛'], ['分钟前', '分鐘前'],
  ['语言', '語言'], ['图片', '圖片'], ['图文', '圖文'], ['音频', '音訊'],
  ['单独', '單獨'], ['发现', '發現'], ['执行', '執行'], ['暂不', '暫不'],
  ['暂不可用', '暫不可用'], ['标记', '標記'], ['文件。', '檔案。'],
  ['下次再说', '下次再說'], ['远程', '遠端'], ['内置', '內建'], ['须为', '須為'],
  ['链接', '連結'], ['帮助', '說明'], ['问题', '問題'], ['计划', '計畫'],
  ['范围', '範圍'], ['参考', '參考'], ['异常', '異常'], ['检测', '偵測'],
  ['放弃', '放棄'], ['外观', '外觀'], ['就绪', '就緒'], ['准备', '準備'],
  ['说明', '說明'], ['再说', '再說'], ['路径', '路徑'], ['字段', '欄位'],
  ['置顶', '置頂'], ['单影', '單影'], ['写', '寫'], ['图', '圖'], ['记', '記'],
  ['爱', '愛'], ['语', '語'], ['钟', '鐘'], ['独', '獨'], ['轨', '軌'],
  ['调', '調'], ['准', '準'], ['绪', '緒'], ['异', '異'], ['测', '測'],
  ['弃', '棄'], ['观', '觀'], ['弹', '彈'], ['给', '給'], ['顺', '順'],
  ['诊', '診'], ['帮', '幫'], ['链', '鏈'], ['载', '載'], ['径', '徑'],
  ['顶', '頂'], ['题', '題'], ['范', '範'], ['围', '圍'], ['单', '單'],
  ['暂', '暫'], ['参', '參'], ['现', '現'], ['刚', '剛'], ['说', '說'],
  ['远', '遠'], ['须', '須'], ['划', '劃'], ['执', '執'], ['内', '內'],
  ['着', '著'], ['呗', '唄'], ['常见', '常見'], ['见', '見'],
  ['吗', '嗎'], ['浏览器', '瀏覽器'], ['反馈', '意見回饋'], ['常见问题', '常見問題'], ['隐私政策', '隱私權政策'],
  ['下载记录', '下載紀錄'], ['已保存', '已儲存'], ['保存到本地', '儲存到本機'], ['保存', '儲存'],
  ['加载', '載入'], ['单视频', '單一影片'], ['自定义', '自訂'], ['二维码', 'QR Code'],
  ['视频 ID', '影片 ID'], ['下载', '下載'], ['设置', '設定'], ['默认', '預設'],
  ['主题', '主題'], ['标题', '標題'], ['识别', '識別'], ['页面', '頁面'],
  ['刷新', '重新整理'], ['打开', '開啟'], ['点击', '點擊'], ['选择', '選擇'],
  ['继续', '繼續'], ['读取', '讀取'], ['当前', '目前'], ['已经', '已經'],
  ['还有', '還有'], ['这样', '這樣'], ['无法', '無法'], ['暂时', '暫時'],
  ['后台', '背景'], ['会员', '會員'], ['规则', '規則'], ['学习', '學習'],
  ['仅', '僅'], ['用于', '用於'], ['维护', '維護'], ['赞赏', '贊賞'],
  ['清空', '清除'], ['支持', '支援'], ['失败', '失敗'], ['尝试', '嘗試'],
  ['备用', '備用'], ['优先', '優先'], ['集数', '集數'], ['暂停', '暫停'],
  ['历史', '歷史'], ['记录', '記錄'], ['信息', '資訊'], ['确定', '確定'],
  ['关闭', '關閉'], ['内容', '內容'], ['获取', '取得'], ['文件夹', '資料夾'],
  ['质量', '品質'], ['同时', '同時'], ['类型', '類型'], ['筛选', '篩選'],
  ['状态', '狀態'], ['过期', '過期'], ['登录', '登入'], ['账号', '帳號'],
  ['帐户', '帳戶'], ['访问', '存取'], ['帖子', '貼文'], ['悬浮', '浮動'],
  ['选中', '選取'], ['创建', '建立'], ['独立', '獨立'], ['序号', '序號'],
  ['媒体', '媒體'], ['地址', '網址'], ['权限', '權限'], ['删除', '刪除'],
  ['切换', '切換'], ['扩展', '擴充功能'], ['图标', '圖示'], ['按钮', '按鈕'],
  ['任务', '任務'], ['队列', '佇列'], ['批量', '批次'], ['首页', '首頁'],
  ['赞助', '贊助'], ['广告', '廣告'], ['隐藏', '隱藏'], ['显示', '顯示'],
  ['恢复', '恢復'], ['重试', '重試'], ['取消', '取消'], ['完成', '完成'],
  ['等待', '等待'], ['暂无', '暫無'], ['作品', '作品'], ['轮播', '輪播'],
  ['实', '實'], ['际', '際'], ['号', '號'], ['时', '時'], ['间', '間'],
  ['条', '條'], ['来', '來'], ['还', '還'], ['从', '從'], ['页', '頁'],
  ['库', '庫'], ['开', '開'], ['关', '關'], ['复', '復'], ['视', '視'],
  ['频', '頻'], ['认', '認'], ['读', '讀'], ['护', '護'], ['显', '顯'],
  ['发', '發'], ['级', '級'], ['选', '選'], ['择', '擇'], ['创', '創'],
  ['别', '別'], ['线', '線'], ['响', '響'], ['请', '請'], ['获', '獲'],
  ['联', '聯'], ['络', '絡'], ['键', '鍵'], ['导', '導'], ['资', '資'],
  ['讯', '訊'], ['应', '應'], ['该', '該'], ['录', '錄'], ['辑', '輯'],
  ['续', '續'], ['处', '處'], ['会', '會'], ['将', '將'], ['动', '動'],
  ['过', '過'], ['对', '對'], ['问', '問'], ['隐', '隱'], ['评', '評'],
  ['样', '樣'], ['结', '結'], ['蓝', '藍'], ['苍', '蒼'], ['雾', '霧'],
  ['余', '餘'], ['烬', '燼'], ['铜', '銅'], ['烟', '煙'], ['绯', '緋'],
  ['红', '紅'], ['绿', '綠'], ['总', '總'], ['预', '預'], ['质', '質'],
  ['邮', '郵'], ['检', '檢'], ['错', '錯'], ['误', '誤'], ['备', '備'],
  ['转', '轉'], ['换', '換'], ['数', '數'], ['没', '沒'], ['满', '滿'],
  ['标', '標'], ['极', '極'], ['变', '變'], ['设', '設'], ['计', '計'],
  ['统', '統'], ['进', '進'], ['传', '傳'], ['递', '遞'], ['压', '壓'],
  ['缩', '縮'], ['览', '覽'], ['画', '畫'], ['层', '層'], ['区', '區'],
  ['网', '網'], ['连', '連'], ['节', '節'], ['约', '約'], ['据', '據'],
  ['断', '斷'], ['删', '刪'], ['无', '無'], ['长', '長'], ['让', '讓'],
  ['启', '啟'], ['优', '優'], ['试', '試'], ['验', '驗'], ['证', '證'],
  ['务', '務'], ['队', '隊'], ['这', '這'], ['旧', '舊'], ['东', '東'],
  ['边', '邊'], ['彻', '徹'], ['话', '話'], ['游', '遊'], ['个', '個'],
  ['几', '幾'], ['里', '裡'], ['并', '並'], ['与', '與'], ['为', '為'],
  ['后', '後'], ['点', '點'], ['项', '項'], ['历', '歷'], ['纪', '紀'],
  ['干', '幹'], ['么', '麼'], ['们', '們'], ['称', '稱'], ['类', '類'],
  ['扫', '掃'], ['描', '描'], ['详', '詳'], ['细', '細'], ['进', '進']
];

function evalObj(src) {
  return vm.runInNewContext('(' + src + ')');
}

function toTraditional(value) {
  return traditionalPhrases.reduce((text, [source, target]) => text.split(source).join(target), value);
}

function placeholders(value) {
  return String(value).match(PLACEHOLDER) || [];
}

const source = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const first = source.split('const languages')[0];
const match = first.match(/const messages = \{([\s\S]*)\};\s*$/);
if (!match) {
  console.error('messages object not found');
  process.exit(1);
}
const messages = evalObj('{' + match[1] + '}');
const zhCN = messages['zh-CN'];
const en = messages.en;
if (!zhCN || !en) {
  console.error('zh-CN or en pack missing');
  process.exit(1);
}
const keys = Object.keys(zhCN);

const extra = JSON.parse(readFileSync(extraPath, 'utf8'));

const localized = {};
localized['zh-TW'] = Object.fromEntries(
  keys.map((key) => [key, toTraditional(String(zhCN[key]))])
);
Object.assign(localized['zh-TW'], LANG_NAMES, { chinese: '簡體中文' });

for (const lang of ['ja', 'ko', 'es', 'fr', 'pt-BR', 'de']) {
  const pack = {};
  for (const key of keys) {
    if (extra[lang]?.[key]) pack[key] = extra[lang][key];
    else {
      throw new Error(`Missing ${lang}.${key}. Add a localized entry to scripts/i18n-extra-packs.json.`);
    }
  }
  Object.assign(pack, LANG_NAMES);
  localized[lang] = pack;
}

const leftover = [];
for (const lang of EXTRA_LANGS) {
  const missing = keys.filter((key) => !(key in localized[lang]));
  if (missing.length) leftover.push(lang + ' missing ' + missing.join(','));
  for (const key of keys) {
    const srcPh = placeholders(zhCN[key]).sort().join(',');
    const dstPh = placeholders(localized[lang][key]).sort().join(',');
    if (srcPh !== dstPh) leftover.push(lang + '.' + key + ' placeholders ' + srcPh + ' => ' + dstPh);
  }
  const blob = JSON.stringify(localized[lang]);
  if (/Facebook|\bGIF\b|TikTok|틱톡/.test(blob)) leftover.push(lang + ' still has foreign product terms');
}
if (leftover.length) {
  console.error(leftover.join('\n'));
  process.exit(1);
}

function serialize(obj) {
  return JSON.stringify(obj, null, 4)
    .split('\n')
    .map((line, index) => (index === 0 ? line : '  ' + line))
    .join('\n');
}

const languagesLit = `Object.freeze([["zh-CN","简体中文"],["zh-TW","繁體中文"],["en","English"],["ja","日本語"],["ko","한국어"],["es","Español"],["fr","Français"],["pt-BR","Português (Brasil)"],["de","Deutsch"]].map((entry) => Object.freeze(entry)))`;
const themeMessages = {
  'zh-CN': {
    'theme-obsidian': '黑曜石', 'theme-deep-ocean': '深海', 'theme-mist-cyan': '雾青', 'theme-night-purple': '夜紫',
    'theme-ember-orange': '余烬橙', 'theme-copper-smoke': '铜烟', 'theme-dark-crimson': '深绯红', 'theme-pine-mist': '松雾'
  },
  'zh-TW': {
    'theme-obsidian': '黑曜石', 'theme-deep-ocean': '深海', 'theme-mist-cyan': '霧青', 'theme-night-purple': '夜紫',
    'theme-ember-orange': '餘燼橙', 'theme-copper-smoke': '銅煙', 'theme-dark-crimson': '深緋紅', 'theme-pine-mist': '松霧'
  },
  en: {
    'theme-obsidian': 'Obsidian', 'theme-deep-ocean': 'Deep Ocean', 'theme-mist-cyan': 'Mist Cyan', 'theme-night-purple': 'Night Purple',
    'theme-ember-orange': 'Ember Orange', 'theme-copper-smoke': 'Copper Smoke', 'theme-dark-crimson': 'Dark Crimson', 'theme-pine-mist': 'Pine Mist'
  },
  ja: {
    'theme-obsidian': 'オブシディアン', 'theme-deep-ocean': 'ディープオーシャン', 'theme-mist-cyan': 'ミストシアン', 'theme-night-purple': 'ナイトパープル',
    'theme-ember-orange': 'エンバーオレンジ', 'theme-copper-smoke': 'コッパースモーク', 'theme-dark-crimson': 'ダーククリムゾン', 'theme-pine-mist': 'パインミスト'
  },
  ko: {
    'theme-obsidian': '옵시디언', 'theme-deep-ocean': '딥 오션', 'theme-mist-cyan': '미스트 시안', 'theme-night-purple': '나이트 퍼플',
    'theme-ember-orange': '엠버 오렌지', 'theme-copper-smoke': '코퍼 스모크', 'theme-dark-crimson': '다크 크림슨', 'theme-pine-mist': '파인 미스트'
  },
  es: {
    'theme-obsidian': 'Obsidiana', 'theme-deep-ocean': 'Océano profundo', 'theme-mist-cyan': 'Cian brumoso', 'theme-night-purple': 'Púrpura nocturno',
    'theme-ember-orange': 'Naranja brasa', 'theme-copper-smoke': 'Humo de cobre', 'theme-dark-crimson': 'Carmesí oscuro', 'theme-pine-mist': 'Niebla de pino'
  },
  fr: {
    'theme-obsidian': 'Obsidienne', 'theme-deep-ocean': 'Océan profond', 'theme-mist-cyan': 'Cyan brumeux', 'theme-night-purple': 'Violet nocturne',
    'theme-ember-orange': 'Orange braise', 'theme-copper-smoke': 'Fumée cuivrée', 'theme-dark-crimson': 'Cramoisi sombre', 'theme-pine-mist': 'Brume de pin'
  },
  'pt-BR': {
    'theme-obsidian': 'Obsidiana', 'theme-deep-ocean': 'Oceano profundo', 'theme-mist-cyan': 'Ciano enevoado', 'theme-night-purple': 'Roxo noturno',
    'theme-ember-orange': 'Laranja brasa', 'theme-copper-smoke': 'Fumaça de cobre', 'theme-dark-crimson': 'Carmesim escuro', 'theme-pine-mist': 'Névoa de pinho'
  },
  de: {
    'theme-obsidian': 'Obsidian', 'theme-deep-ocean': 'Tiefer Ozean', 'theme-mist-cyan': 'Nebelcyan', 'theme-night-purple': 'Nachtviolett',
    'theme-ember-orange': 'Glutorange', 'theme-copper-smoke': 'Kupferrauch', 'theme-dark-crimson': 'Dunkles Karmesin', 'theme-pine-mist': 'Kiefernnebel'
  }
};
const injected = `  const languages = ${languagesLit};
  const localizedMessages = ${serialize(localized)};
  Object.assign(messages, localizedMessages);
  const themeMessages = ${serialize(themeMessages)};
  Object.entries(themeMessages).forEach(([code, labels]) => Object.assign(messages[code], labels));
`;

const start = source.indexOf('  const languages =');
const end = source.indexOf('  let preference =');
if (start < 0 || end < 0 || end <= start) {
  console.error('localizedMessages block not found');
  process.exit(1);
}

const next = source.slice(0, start) + injected + '\n' + source.slice(end);
writeFileSync(path, next);
const check = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
if (check.status !== 0) {
  console.error(check.stderr || check.stdout);
  process.exit(1);
}
console.log('updated', path);
console.log('supported zh-CN,en,' + EXTRA_LANGS.join(','));
console.log('keys', keys.length);
