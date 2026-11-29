/** Canonical 7 themes (v4.0+ fixed set). Each has 6 core tokens; see globals.css for the CSS variables. */
export interface ThemeDef {
  id: 't1' | 't2' | 't3' | 't4' | 't5' | 't6' | 't7';
  name: string;
  swatch: [string, string, string, string, string, string];
}

export const THEMES: ThemeDef[] = [
  { id: 't1', name: 'Deep Navy Blue', swatch: ['#0B1830', '#2457D6', '#1687A7', '#17A889', '#E7C873', '#DCE8F7'] },
  { id: 't2', name: 'Navy Gold', swatch: ['#111A2D', '#2847A7', '#A37A28', '#D0A84B', '#F0D995', '#EFE8D7'] },
  { id: 't3', name: 'Emerald Gold', swatch: ['#11332B', '#0E7663', '#2C9277', '#B4862A', '#E8CE88', '#E2F0EA'] },
  { id: 't4', name: 'Forest Sage', swatch: ['#17352C', '#356E58', '#73977E', '#A58E4D', '#D9D2AA', '#E5ECE5'] },
  { id: 't5', name: 'Deep Teal', swatch: ['#08323A', '#087A83', '#1597A3', '#D2704C', '#E9B59B', '#DDEDEF'] },
  { id: 't6', name: 'Onyx Gold', swatch: ['#15171C', '#343942', '#6A717C', '#B89032', '#E0C76F', '#E6E8EC'] },
  { id: 't7', name: 'Pure White', swatch: ['#FFFFFF', '#171B20', '#343B44', '#6B7680', '#D47A4A', '#FAFAF8'] },
];

export const DEFAULT_THEME: ThemeDef['id'] = 't1';
