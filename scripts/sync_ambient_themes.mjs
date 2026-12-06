import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const extensionDir = path.resolve(scriptDir, '..');
const catalogPath = path.join(extensionDir, 'shared', 'themes.json');
const stylesheetPath = path.join(extensionDir, 'shared', 'design-system.css');
const sourcePath = path.resolve(extensionDir, '..', '..', '主题', 'themes-ambient-dark-v3.json');

const LIGHT_EFFECTS = {
  surfaceBlur: '0px',
  headerBlur: '0px',
  noiseOpacity: 0,
  shadow: '0 8px 24px rgba(24, 24, 27, 0.12)'
};

const ORIGINAL_THEMES = [
  {
    id: 'tokyo-love', name: '东爱主题', mode: 'light',
    colors: { background: '#FFFBF7', surface: '#F6F3EE', surfaceHover: '#EFEAE3', surfaceStrong: '#E9E3DA', border: '#E2DDD6', borderSoft: '#EBE6DF', textPrimary: '#1C1C1E', textSecondary: '#4F5360', textMuted: '#676C76', primary: '#1E2A44', primaryStrong: '#1E2A44', primaryHover: '#34435F', primarySoft: '#EDF0F5', primaryBorder: '#AAB4C5', accent: '#E43D30', accentSecondary: '#C8B9A6' },
    gradients: { background: 'none', primaryButton: 'linear-gradient(135deg, #34435F, #1E2A44)', preview: 'linear-gradient(135deg, #1E2A44 5%, #34435F 60%, #E43D30 100%)', header: 'linear-gradient(90deg, #1E2A44 0%, #E43D30 65%, transparent 100%)' },
    effects: LIGHT_EFFECTS
  },
  {
    id: 'manchester-sea', name: '海边的曼彻斯特', mode: 'light',
    colors: { background: '#F1F2ED', surface: '#F8F9F7', surfaceHover: '#E9EEF0', surfaceStrong: '#DCE5E8', border: '#C7D0D1', borderSoft: '#DEE4E3', textPrimary: '#2C3440', textSecondary: '#48545C', textMuted: '#58656C', primary: '#2F5F73', primaryStrong: '#2C3440', primaryHover: '#476E7F', primarySoft: '#E5EEF0', primaryBorder: '#91ACB7', accent: '#8A3B3A', accentSecondary: '#A79885' },
    gradients: { background: 'none', primaryButton: 'linear-gradient(135deg, #6F8C97, #2F5F73 62%, #2C3440)', preview: 'linear-gradient(135deg, #6F8C97, #2F5F73 65%, #8A3B3A)', header: 'linear-gradient(90deg, #6F8C97 0%, #2F5F73 58%, #8A3B3A 85%, transparent 100%)' },
    effects: LIGHT_EFFECTS
  },
  {
    id: 'chinese-odyssey', name: '大话西游', mode: 'light',
    colors: { background: '#F7F1E6', surface: '#FCF8F0', surfaceHover: '#F1E5D5', surfaceStrong: '#EAD8C3', border: '#D8C3A6', borderSoft: '#E9DBCA', textPrimary: '#292724', textSecondary: '#5C4A3F', textMuted: '#685A50', primary: '#6B4E3A', primaryStrong: '#513A2D', primaryHover: '#87583A', primarySoft: '#F3E4D3', primaryBorder: '#C69A77', accent: '#C97A3E', accentSecondary: '#A6456B', deepBlue: '#1E2A44' },
    gradients: { background: 'none', primaryButton: 'linear-gradient(135deg, #C97A3E, #91563A 56%, #6B4E3A)', preview: 'linear-gradient(135deg, #D8C3A6, #C97A3E 50%, #A6456B)', header: 'linear-gradient(90deg, #D8C3A6 0%, #C97A3E 48%, #A6456B 82%, transparent 100%)' },
    effects: LIGHT_EFFECTS
  }
];

function tokenBlock(theme) {
  const c = theme.colors;
  const g = theme.gradients;
  const e = theme.effects;
  return `.dl-kit[data-theme="${theme.id}"],\nbody[data-theme="${theme.id}"] {\n` +
    `  --bg: ${c.background};\n  --surface: ${c.surface};\n  --surface-hover: ${c.surfaceHover};\n  --surface-strong: ${c.surfaceStrong};\n  --border: ${c.border};\n  --border-soft: ${c.borderSoft};\n  --text-primary: ${c.textPrimary};\n  --text-secondary: ${c.textSecondary};\n  --text-muted: ${c.textMuted};\n  --text: ${c.textPrimary};\n  --muted: ${c.textSecondary};\n  --soft-muted: ${c.textMuted};\n  --footer-bg: ${c.surface};\n  --footer-text: ${c.textSecondary};\n  --brand: ${c.primary};\n  --brand-strong: ${c.primaryStrong};\n  --brand-hover: ${c.primaryHover};\n  --brand-soft: ${c.primarySoft};\n  --brand-border: ${c.primaryBorder};\n  --brand-cta: ${g.primaryButton};\n  --brand-accent: ${c.accent};\n  --brand-accent-secondary: ${c.accentSecondary};\n  --brand-deep-blue: ${c.deepBlue || c.background};\n  --brand-preview: ${g.preview};\n  --brand-header: ${g.header};\n  --theme-background: ${g.background};\n  --theme-surface-blur: ${e.surfaceBlur};\n  --theme-header-blur: ${e.headerBlur};\n  --theme-noise-opacity: ${e.noiseOpacity};\n  --dl-shadow: ${e.shadow};\n  --dl-primary: var(--brand);\n  --dl-primary-strong: var(--brand-strong);\n  --dl-primary-hover: var(--brand-hover);\n  --dl-primary-soft: var(--brand-soft);\n  --dl-primary-border: var(--brand-border);\n  --dl-primary-contrast: #ffffff;\n  --dl-bg: var(--bg);\n  --dl-surface: var(--surface);\n  --dl-border: var(--border);\n  --dl-text: var(--text-primary);\n  --dl-text-secondary: var(--text-secondary);\n  --dl-text-muted: var(--text-muted);\n  --dl-header-text: var(--text-primary);\n}\n\n`;
}

function swatchBlock(theme) {
  return `.dl-kit .ig-dl-settings-theme-swatch[data-theme="${theme.id}"] {\n  background: ${theme.gradients.preview}, ${theme.colors.background};\n  border-color: ${theme.colors.border};\n}\n`;
}

function createCatalog(source) {
  return {
    version: 3,
    // The controller still maps its "default" choice to Instagram's current theme.
    defaultTheme: 'instagram',
    themes: [...source.themes]
  };
}

function createThemeCss(themes) {
  const tokens = themes.map(tokenBlock).join('');
  const swatches = themes.map(swatchBlock).join('\n');
  return `/* BEGIN AMBIENT THEME TOKENS */\n/* generated by scripts/sync_ambient_themes.mjs; do not edit by hand */\n\n${tokens}/* END AMBIENT THEME TOKENS */\n\nbody[data-theme] .popup {\n  background: var(--theme-background, none), var(--bg);\n}\n\n/* Theme surfaces are limited to the extension root and popup body. */\n.dl-kit[data-theme] .dl-kit-menu {\n  background: var(--theme-background, none), var(--dl-bg);\n  box-shadow: var(--dl-shadow);\n  backdrop-filter: blur(var(--theme-surface-blur, 0px));\n}\n\n.dl-kit[data-theme] .dl-kit-header {\n  background: var(--brand-header, none), var(--surface);\n  backdrop-filter: blur(var(--theme-header-blur, 0px));\n}\n\n${swatches}`;
}

const [sourceText, css] = await Promise.all([readFile(sourcePath, 'utf8'), readFile(stylesheetPath, 'utf8')]);
const source = JSON.parse(sourceText);
if (source.version !== 3 || !Array.isArray(source.themes) || source.themes.length !== 8) throw new Error('Expected the eight v3 ambient themes.');
const catalog = createCatalog(source);
const required = ['mode', 'colors', 'gradients', 'effects'];
for (const theme of catalog.themes) {
  if (!required.every((key) => theme[key])) throw new Error(`Incomplete theme: ${theme.id}`);
}

const existingAmbient = /(?:\.dl-kit\[data-theme="tokyo-love"\],[\s\S]*?)(?=\/\* END THEME TOKENS \*\/)/;
const generatedAmbient = /\/\* BEGIN AMBIENT THEME TOKENS \*\/[\s\S]*?(?=\/\* END THEME TOKENS \*\/)/;
const marker = generatedAmbient.test(css) ? generatedAmbient : existingAmbient;
if (!marker.test(css)) throw new Error('Ambient theme section not found in design-system.css.');
const nextCss = css.replace(marker, createThemeCss(catalog.themes) + '\n\n');

await Promise.all([
  writeFile(catalogPath, JSON.stringify(catalog, null, 2) + '\n'),
  writeFile(stylesheetPath, nextCss)
]);

console.log(`Synced ${catalog.themes.length} themes (${source.themes.length} ambient dark themes).`);
