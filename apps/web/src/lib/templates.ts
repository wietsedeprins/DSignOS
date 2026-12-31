import {
  type Brand,
  type BuiltInFont,
  type Font,
  type Media,
  readableOn,
  type ShapeElement,
  type TextElement,
  type Zone,
} from '@dsignos/contracts';
import type { Size } from './layouts';

export const SECTORS = ['horeca', 'winkel', 'evenement', 'noodmelding'] as const;
export type Sector = (typeof SECTORS)[number];

export const SECTOR_LABELS: Record<Sector, string> = {
  horeca: 'Horeca',
  winkel: 'Winkel',
  evenement: 'Evenement',
  noodmelding: 'Noodmelding',
};

/** The house style where there is one, and otherwise what suits the template. */
interface Style {
  primary: string;
  /** Text on it. */
  onPrimary: string;
  accent: string;
  onAccent: string;
  heading: Font;
  body: Font;
  logo: Media | null;
}

interface Look {
  primary: string;
  accent: string;
  heading: BuiltInFont;
  body: BuiltInFont;
}

export interface Design extends Size {
  background: string;
  zones: Zone[];
}

export interface Template {
  id: string;
  name: string;
  description: string;
  sector: Sector;
  sizes: Size[];
  look: Look;
  /** In the size that was chosen. */
  parts: (style: Style, size: Size) => { background: string; zones: (Zone | null)[] };
}

const LANDSCAPE: Size = { width: 1920, height: 1080 };
const PORTRAIT: Size = { width: 1080, height: 1920 };

type Box = readonly [x: number, y: number, width: number, height: number];

const place = ([x, y, width, height]: Box) => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.round(width),
  height: Math.round(height),
});

const zone = (name: string, box: Box, fit: Zone['fit'] = 'contain'): Zone => ({
  ...{ name, ...place(box), fit, lock: 'none', action: null, content: null },
});

type TextLook = Pick<TextElement, 'font' | 'size' | 'color'> & Partial<TextElement>;

const text = (name: string, box: Box, words: string, look: TextLook): Zone => ({
  ...{ name, ...place(box), fit: 'contain', lock: 'none', action: null },
  content: {
    ...{ type: 'text', text: words, bold: false, italic: false, background: null },
    ...{ align: 'left', vertical: 'middle', ...look },
  },
});

/** About the width of a letter in the widest of our fonts, as a part of its height. */
export const LETTER = 0.64;

/** Smaller when it would not fit on one line, also with a wide font of the customer. */
const title = (name: string, box: Box, words: string, look: TextLook): Zone =>
  text(name, box, words, {
    ...look,
    size: Math.min(look.size, Math.floor(box[2] / (words.length * LETTER))),
  });

const shape = (
  name: string,
  box: Box,
  color: string,
  look: Partial<Omit<ShapeElement, 'type' | 'color'>> = {},
): Zone => ({
  ...{ name, ...place(box), fit: 'contain', lock: 'none', action: null },
  content: { type: 'shape', shape: 'rectangle', color, opacity: 100, radius: 0, ...look },
});

const logo = ({ logo: media }: Style, box: Box): Zone | null =>
  media && { ...zone('Logo', box), content: { type: 'media', media } };

const bold = true;
const center = { align: 'center' } as const;
const top = { vertical: 'top' } as const;

const HORECA: Template[] = [
  {
    ...{ id: 'dagschotel', name: 'Dagschotel', sector: 'horeca', sizes: [LANDSCAPE] },
    description: 'Een foto, het gerecht van de dag en de prijs.',
    look: { primary: '#23332b', accent: '#e9b44c', heading: 'playfair-display', body: 'lora' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        zone('Foto', [0, 0, 960, 1080], 'cover'),
        logo(style, [1560, 60, 280, 150]),
        title('Titel', [1040, 230, 800, 160], 'Dagschotel', {
          ...{ font: style.heading, size: 130, bold, color: style.onPrimary },
        }),
        shape('Lijn', [1040, 410, 200, 10], style.accent),
        text('Gerecht', [1040, 460, 800, 270], 'Stoofvlees met frietjes en een slaatje', {
          ...{ font: style.body, size: 68, color: style.onPrimary, ...top },
        }),
        shape('Vlak achter de prijs', [1040, 800, 420, 160], style.accent, { radius: 80 }),
        title('Prijs', [1040, 800, 420, 160], '€ 19,50', {
          ...{ font: style.heading, size: 88, bold, color: style.onAccent, ...center },
        }),
      ],
    }),
  },
  {
    ...{ id: 'menukaart', name: 'Menukaart', sector: 'horeca', sizes: [LANDSCAPE] },
    description: 'Je producten en prijzen naast een sfeerfoto.',
    look: { primary: '#2b2118', accent: '#d98e4a', heading: 'oswald', body: 'inter' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        zone('Sfeerfoto', [0, 0, 600, 1080], 'cover'),
        shape('Lijn', [600, 0, 12, 1080], style.accent),
        title('Titel', [680, 40, 860, 150], 'Onze kaart', {
          ...{ font: style.heading, size: 110, bold, color: style.onPrimary },
        }),
        logo(style, [1600, 40, 260, 150]),
        zone('Menukaart (app)', [680, 210, 1180, 830]),
      ],
    }),
  },
  {
    ...{ id: 'happy-hour', name: 'Happy hour', sector: 'horeca', sizes: [LANDSCAPE, PORTRAIT] },
    description: 'Een korte boodschap in grote letters.',
    look: { primary: '#5b1a6b', accent: '#ffb627', heading: 'pacifico', body: 'montserrat' },
    parts: (style, { width, height }) => ({
      background: style.primary,
      zones: [
        shape('Cirkel', [width - 620, height - 620, 620, 620], style.accent, {
          ...{ shape: 'ellipse', opacity: 25 },
        }),
        shape('Kleine cirkel', [60, 60, 300, 300], style.accent, { shape: 'ellipse', opacity: 25 }),
        title('Titel', [60, height / 2 - 320, width - 120, 280], 'Happy hour', {
          ...{ font: style.heading, size: width > height ? 220 : 170, color: style.onPrimary },
          ...center,
        }),
        text('Uitleg', [80, height / 2, width - 160, 170], 'Twee cocktails voor de prijs van één', {
          ...{ font: style.body, size: 64, color: style.onPrimary, ...center },
        }),
        shape('Vlak achter de uren', [width / 2 - 340, height / 2 + 210, 680, 150], style.accent, {
          radius: 75,
        }),
        title('Uren', [width / 2 - 340, height / 2 + 210, 680, 150], 'van 17 tot 19 uur', {
          ...{ font: style.body, size: 64, bold, color: style.onAccent, ...center },
        }),
        logo(style, [width / 2 - 200, 50, 400, 150]),
      ],
    }),
  },
  {
    ...{ id: 'gratis-wifi', name: 'Gratis wifi', sector: 'horeca', sizes: [PORTRAIT] },
    description: 'Een code waarmee gasten meteen op de wifi zitten.',
    look: { primary: '#f4efe6', accent: '#2a6f6b', heading: 'montserrat', body: 'montserrat' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        shape('Bovenkant', [0, 0, 1080, 560], style.accent),
        logo(style, [390, 60, 300, 150]),
        title('Titel', [60, 230, 960, 170], 'Gratis wifi', {
          ...{ font: style.heading, size: 140, bold, color: style.onAccent, ...center },
        }),
        text('Uitleg', [60, 400, 960, 100], 'Scan de code met je telefoon', {
          ...{ font: style.body, size: 52, color: style.onAccent, ...center },
        }),
        zone('Wifi delen (app)', [140, 680, 800, 900]),
        text('Onderaan', [60, 1680, 960, 120], 'Geniet van je bezoek', {
          ...{ font: style.body, size: 56, color: style.onPrimary, ...center },
        }),
      ],
    }),
  },
];

const RETAIL: Template[] = [
  {
    ...{ id: 'korting', name: 'Korting', sector: 'winkel', sizes: [LANDSCAPE, PORTRAIT] },
    description: 'Een groot percentage dat van ver opvalt.',
    look: { primary: '#d7263d', accent: '#ffffff', heading: 'bebas-neue', body: 'montserrat' },
    parts: (style, { width, height }) => ({
      background: style.primary,
      zones: [
        title('Boven', [60, height / 2 - 470, width - 120, 110], 'Alleen deze week', {
          ...{ font: style.body, size: 72, bold, color: style.onPrimary, ...center },
        }),
        title('Korting', [40, height / 2 - 370, width - 80, 480], '-20%', {
          ...{ font: style.heading, size: 480, color: style.onPrimary, ...center },
        }),
        shape('Balk', [0, height / 2 + 150, width, 170], style.accent),
        title('Waarop', [40, height / 2 + 150, width - 80, 170], 'op alle winterjassen', {
          ...{ font: style.body, size: 84, bold, color: style.onAccent, ...center },
        }),
        text('Geldig', [60, height / 2 + 360, width - 120, 80], 'Geldig tot en met zaterdag', {
          ...{ font: style.body, size: 48, color: style.onPrimary, ...center },
        }),
      ],
    }),
  },
  {
    ...{ id: 'collectie', name: 'Nieuwe collectie', sector: 'winkel', sizes: [PORTRAIT] },
    description: 'Een foto over het hele scherm met een titel onderaan.',
    look: { primary: '#1c1c1c', accent: '#c9a27e', heading: 'playfair-display', body: 'inter' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        zone('Foto', [0, 0, 1080, 1920], 'cover'),
        shape('Vlak', [0, 1420, 1080, 500], style.primary, { opacity: 85 }),
        shape('Lijn', [80, 1490, 160, 8], style.accent),
        title('Titel', [80, 1520, 920, 160], 'Nieuwe collectie', {
          ...{ font: style.heading, size: 108, bold, color: style.onPrimary },
        }),
        text('Uitleg', [80, 1690, 920, 140], 'Nu in de winkel', {
          ...{ font: style.body, size: 56, color: style.onPrimary, ...top },
        }),
        logo(style, [720, 60, 300, 160]),
      ],
    }),
  },
  {
    ...{ id: 'drie-producten', name: 'Drie producten', sector: 'winkel', sizes: [LANDSCAPE] },
    description: 'Drie foto’s met een naam en een prijs.',
    look: { primary: '#f6f3ee', accent: '#20504f', heading: 'montserrat', body: 'montserrat' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        title('Titel', [80, 40, 1300, 140], 'In de kijker', {
          ...{ font: style.heading, size: 96, bold, color: style.onPrimary },
        }),
        logo(style, [1560, 40, 280, 140]),
        ...[0, 1, 2].flatMap((index) => {
          const [x, nth] = [80 + index * 600, index + 1];
          return [
            zone(`Foto ${nth}`, [x, 210, 560, 560], 'cover'),
            text(`Product ${nth}`, [x, 790, 560, 90], `Product ${nth}`, {
              ...{ font: style.body, size: 52, color: style.onPrimary },
            }),
            shape(`Vlak achter prijs ${nth}`, [x, 900, 300, 110], style.accent, { radius: 16 }),
            title(`Prijs ${nth}`, [x, 900, 300, 110], '€ 24,95', {
              ...{ font: style.heading, size: 60, bold, color: style.onAccent, ...center },
            }),
          ];
        }),
      ],
    }),
  },
  {
    ...{ id: 'openingsuren', name: 'Openingsuren', sector: 'winkel', sizes: [PORTRAIT] },
    description: 'De uren per dag, voor aan het raam.',
    look: { primary: '#102a43', accent: '#f0b429', heading: 'oswald', body: 'inter' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        logo(style, [340, 80, 400, 200]),
        title('Titel', [60, 320, 960, 170], 'Openingsuren', {
          ...{ font: style.heading, size: 130, bold, color: style.onPrimary, ...center },
        }),
        shape('Lijn', [440, 520, 200, 10], style.accent),
        text(
          'Dagen',
          [100, 600, 440, 900],
          'Maandag\nDinsdag\nWoensdag\nDonderdag\nVrijdag\nZaterdag\nZondag',
          { font: style.body, size: 72, color: style.onPrimary, ...top },
        ),
        text(
          'Uren',
          [540, 600, 440, 900],
          'gesloten\n10 – 18 u\n10 – 18 u\n10 – 18 u\n10 – 20 u\n10 – 18 u\ngesloten',
          { font: style.body, size: 72, bold, color: style.onPrimary, align: 'right', ...top },
        ),
        text('Onderaan', [60, 1620, 960, 160], 'Tot binnenkort!', {
          ...{ font: style.body, size: 60, color: style.onPrimary, ...center },
        }),
      ],
    }),
  },
];

const EVENTS: Template[] = [
  {
    ...{ id: 'welkom', name: 'Welkom', sector: 'evenement', sizes: [LANDSCAPE, PORTRAIT] },
    description: 'De naam van je evenement voor aan de ingang.',
    look: { primary: '#0b3954', accent: '#ff6663', heading: 'montserrat', body: 'inter' },
    parts: (style, { width, height }) => ({
      background: style.primary,
      zones: [
        shape('Rand', [0, 0, 40, height], style.accent),
        logo(style, [120, 80, 360, 180]),
        text('Welkom', [120, height / 2 - 230, width - 200, 100], 'Welkom op', {
          ...{ font: style.body, size: 72, color: style.onPrimary },
        }),
        text('Naam', [120, height / 2 - 130, width - 200, 330], 'Naam van je evenement', {
          ...{ font: style.heading, size: 130, bold, color: style.onPrimary, ...top },
        }),
        text('Datum', [120, height / 2 + 250, width - 200, 90], 'zaterdag 12 juni, vanaf 14 uur', {
          ...{ font: style.body, size: 56, color: style.onPrimary },
        }),
      ],
    }),
  },
  {
    ...{ id: 'programma', name: 'Programma', sector: 'evenement', sizes: [PORTRAIT] },
    description: 'Wat er in je agenda staat, onder een titel.',
    look: { primary: '#201547', accent: '#19c5a9', heading: 'oswald', body: 'inter' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        shape('Bovenkant', [0, 0, 1080, 360], style.accent),
        title('Titel', [60, 90, 660, 180], 'Programma', {
          ...{ font: style.heading, size: 130, bold, color: style.onAccent },
        }),
        logo(style, [740, 90, 280, 180]),
        zone('Agenda (app)', [60, 420, 960, 1300]),
        text('Onderaan', [60, 1760, 960, 100], 'Veel plezier!', {
          ...{ font: style.body, size: 52, color: style.onPrimary, ...center },
        }),
      ],
    }),
  },
  {
    ...{ id: 'wegwijzer', name: 'Wegwijzer', sector: 'evenement', sizes: [LANDSCAPE] },
    description: 'Een grote pijl met waar ze naartoe wijst.',
    look: { primary: '#ffffff', accent: '#0057b8', heading: 'montserrat', body: 'inter' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        shape('Pijl', [1140, 270, 680, 540], style.accent, { shape: 'arrow' }),
        title('Waarheen', [100, 320, 980, 240], 'Zaal 1', {
          ...{ font: style.heading, size: 210, bold, color: style.onPrimary },
        }),
        text('Uitleg', [100, 580, 980, 170], 'Onthaal en vestiaire', {
          ...{ font: style.body, size: 76, color: style.onPrimary, ...top },
        }),
      ],
    }),
  },
  {
    ...{ id: 'sponsors', name: 'Sponsors', sector: 'evenement', sizes: [LANDSCAPE] },
    description: 'Een afspeellijst met logo’s onder een titel.',
    look: { primary: '#ffffff', accent: '#1f2937', heading: 'montserrat', body: 'inter' },
    parts: (style) => ({
      background: style.primary,
      zones: [
        shape('Bovenkant', [0, 0, 1920, 220], style.accent),
        title('Titel', [80, 40, 1760, 140], 'Met dank aan onze sponsors', {
          ...{ font: style.heading, size: 92, bold, color: style.onAccent, ...center },
        }),
        zone('Logo’s (afspeellijst)', [160, 280, 1600, 740]),
      ],
    }),
  },
];

/** These have colours that mean something, so the house style does not change them. */
const alarm = (
  id: string,
  name: string,
  color: string,
  [title, explanation]: [string, string],
): Template => ({
  ...{ id, name, sector: 'noodmelding', sizes: [LANDSCAPE, PORTRAIT], description: explanation },
  look: { primary: color, accent: color, heading: 'inter', body: 'inter' },
  parts: (_, { width, height }) => {
    const [ink, middle] = [readableOn(color), height / 2];
    const wide = width > height;
    return {
      background: color,
      zones: [
        shape('Driehoek', [width / 2 - 130, middle - 440, 260, 230], ink, { shape: 'triangle' }),
        text('Uitroepteken', [width / 2 - 130, middle - 390, 260, 190], '!', {
          ...{ font: 'inter', size: 170, bold, color, ...center },
        }),
        text('Titel', [60, middle - 180, width - 120, wide ? 200 : 300], title, {
          ...{ font: 'inter', size: wide ? 150 : 120, bold, color: ink, ...center },
        }),
        text('Uitleg', [100, middle + (wide ? 50 : 150), width - 200, 400], explanation, {
          ...{ font: 'inter', size: 66, color: ink, ...center, ...top },
        }),
      ],
    };
  },
});

const EMERGENCIES: Template[] = [
  alarm('ontruiming', 'Ontruiming', '#b00020', [
    'Verlaat het gebouw',
    'Blijf kalm. Neem de dichtstbijzijnde nooduitgang en gebruik de lift niet. Volg de medewerkers.',
  ]),
  alarm('blijf-binnen', 'Blijf binnen', '#ffc400', [
    'Blijf binnen',
    'Sluit ramen en deuren. Wacht binnen tot er meer nieuws is en volg de medewerkers.',
  ]),
  alarm('noodweer', 'Noodweer', '#ffc400', [
    'Zoek beschutting',
    'Er komt zwaar weer aan. Ga weg van open terrein, tenten en podia. Volg de medewerkers.',
  ]),
  alarm('hulpdiensten', 'Vrije doorgang', '#b00020', [
    'Maak plaats',
    'Houd de doorgang vrij voor de hulpdiensten. Volg de medewerkers.',
  ]),
  alarm('storing', 'Technische storing', '#0b3d91', [
    'Even geduld',
    'Er is een technische storing. We werken eraan en helpen je zo snel mogelijk verder.',
  ]),
  alarm('gesloten', 'Onverwacht gesloten', '#222222', [
    'We zijn gesloten',
    'We moesten onverwacht sluiten. Onze excuses, en graag tot een volgende keer.',
  ]),
];

export const TEMPLATES: readonly Template[] = [...HORECA, ...RETAIL, ...EVENTS, ...EMERGENCIES];

export type HouseStyle = Pick<Brand, 'colors' | 'logo' | 'headingFont' | 'bodyFont'>;

function styleOf({ primary, accent, heading, body }: Look, brand: HouseStyle | null): Style {
  const { colors = [], logo = null, headingFont = 'montserrat', bodyFont = 'inter' } = brand ?? {};
  // Nobody has chosen a font while both are what they were at first.
  const hasFonts = headingFont !== 'montserrat' || bodyFont !== 'inter';
  const main = colors[0] ?? primary;
  // The second colour of a template might not go with the first one of the customer.
  const second = colors[1] ?? (colors[0] === undefined ? accent : readableOn(main));
  return {
    ...{ primary: main, onPrimary: readableOn(main), accent: second, onAccent: readableOn(second) },
    heading: hasFonts ? headingFont : heading,
    body: hasFonts ? bodyFont : body,
    logo,
  };
}

/** The template as it becomes a layout. Zones without content still have to be filled in. */
export function toDesign(template: Template, size: Size, brand: HouseStyle | null): Design {
  const { background, zones } = template.parts(styleOf(template.look, brand), size);
  return { ...size, background, zones: zones.filter((it) => it !== null) };
}
