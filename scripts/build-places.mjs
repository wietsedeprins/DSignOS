// Makes apps/web/public/places.txt, in which the dashboard looks up a place for the weather. Only
// needed to refresh that file. Download and unpack the npm package cities.json (data of GeoNames,
// CC BY 4.0), and give its directory: node scripts/build-places.mjs <directory>
import { readFileSync, writeFileSync } from 'node:fs';
const [dir] = process.argv.slice(2);
const target = new URL('../apps/web/public/places.txt', import.meta.url);
const load = (f) => JSON.parse(readFileSync(`${dir}/${f}.json`, 'utf8'));
const names = (rows) =>
  new Map((Array.isArray(rows) ? rows : Object.values(rows)).map((r) => [r.code, r.name]));
/** By code, such as BE.VLG. */
const [cities, a1, a2] = [load('cities'), names(load('admin1')), names(load('admin2'))];
// The source has one name per place. These are what people in Belgium call them.
const OTHER = {
  BE: {
    Brussels: 'Brussel, Bruxelles, Brussels',
    Antwerp: 'Antwerpen, Anvers, Antwerp',
    Gent: 'Gand, Ghent',
    Brugge: 'Bruges',
    Liège: 'Luik',
    Namur: 'Namen',
    Mons: 'Bergen',
    Tournai: 'Doornik',
    Leuven: 'Louvain',
    Mechelen: 'Malines',
    Kortrijk: 'Courtrai',
    Ostend: 'Oostende, Ostende, Ostend',
    Ieper: 'Ypres',
    Aalst: 'Alost',
    Dendermonde: 'Termonde',
    Halle: 'Hal',
    Vilvoorde: 'Vilvorde',
    Veurne: 'Furnes',
    Tienen: 'Tirlemont',
    Tongeren: 'Tongres',
    'Sint-Truiden': 'Saint-Trond',
    Arlon: 'Aarlen',
    Wavre: 'Waver',
    Nivelles: 'Nijvel',
    Ath: 'Aat',
    Soignies: 'Zinnik',
    Mouscron: 'Moeskroen',
    Waremme: 'Borgworm',
    Huy: 'Hoei',
    Bastogne: 'Bastenaken',
    Ronse: 'Renaix',
    Geraardsbergen: 'Grammont',
    Oudenaarde: 'Audenarde',
    Lier: 'Lierre',
    Roeselare: 'Roulers',
    Menen: 'Menin',
    Diksmuide: 'Dixmude',
    Nieuwpoort: 'Nieuport',
  },
  NL: { 'The Hague': "Den Haag, 's-Gravenhage, The Hague", "'s-Hertogenbosch": 'Den Bosch' },
  LU: { Luxembourg: 'Luxemburg' },
  FR: { Lille: 'Rijsel', Paris: 'Parijs', Valenciennes: 'Valencijn' },
  DE: { Aachen: 'Aken', Köln: 'Keulen', Munich: 'München, Munich', Berlin: 'Berlijn' },
};
const rows = cities
  .filter((c) => c.country in OTHER)
  .map((c) => {
    const region =
      a2.get(`${c.country}.${c.admin1}.${c.admin2}`) ?? a1.get(`${c.country}.${c.admin1}`) ?? '';
    const other = OTHER[c.country][c.name];
    // Where the source uses English, the first of the other names comes in its place.
    const isEnglish = other?.endsWith(`, ${c.name}`);
    const [name, ...rest] = isEnglish ? other.split(', ') : [c.name, other ?? ''];
    return [
      name,
      rest.join(', '),
      region,
      c.country,
      Number(c.lat).toFixed(2),
      Number(c.lng).toFixed(2),
    ].join('\t');
  });
const used = Object.entries(OTHER).flatMap(([k, v]) =>
  Object.keys(v)
    .filter((n) => !cities.some((c) => c.country === k && c.name === n))
    .map((n) => `${k} ${n}`),
);
if (used.length > 0) throw new Error(`Not in the source: ${used.join(', ')}`);
const all = [...new Set(rows)].sort((a, b) => a.localeCompare(b, 'en'));
writeFileSync(target, `${all.join('\n')}\n`);
console.log(`${all.length} places`);
