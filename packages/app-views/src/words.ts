import type { AppLanguage, WeatherIcon } from '@dsignos/contracts';

export const LOCALES: Readonly<Record<AppLanguage, string>> = {
  nl: 'nl-BE',
  fr: 'fr-BE',
  de: 'de-BE',
  en: 'en-GB',
};

interface Words {
  units: Record<'days' | 'hours' | 'minutes' | 'seconds', [one: string, more: string]>;
  today: string;
  tomorrow: string;
  allDay: string;
  noEvents: string;
  network: string;
  password: string;
  weather: Record<WeatherIcon, string>;
}

export const WORDS: Readonly<Record<AppLanguage, Words>> = {
  nl: {
    units: {
      days: ['dag', 'dagen'],
      hours: ['uur', 'uur'],
      minutes: ['minuut', 'minuten'],
      seconds: ['seconde', 'seconden'],
    },
    today: 'Vandaag',
    tomorrow: 'Morgen',
    allDay: 'hele dag',
    noEvents: 'Geen activiteiten gepland',
    network: 'Netwerk',
    password: 'Wachtwoord',
    weather: {
      clear: 'Zonnig',
      clear_night: 'Helder',
      partly: 'Licht bewolkt',
      partly_night: 'Licht bewolkt',
      cloudy: 'Bewolkt',
      fog: 'Mist',
      rain: 'Regen',
      heavy_rain: 'Zware regen',
      sleet: 'Natte sneeuw',
      snow: 'Sneeuw',
      thunder: 'Onweer',
    },
  },
  fr: {
    units: {
      days: ['jour', 'jours'],
      hours: ['heure', 'heures'],
      minutes: ['minute', 'minutes'],
      seconds: ['seconde', 'secondes'],
    },
    today: 'Aujourd’hui',
    tomorrow: 'Demain',
    allDay: 'toute la journée',
    noEvents: 'Aucune activité prévue',
    network: 'Réseau',
    password: 'Mot de passe',
    weather: {
      clear: 'Ensoleillé',
      clear_night: 'Dégagé',
      partly: 'Peu nuageux',
      partly_night: 'Peu nuageux',
      cloudy: 'Nuageux',
      fog: 'Brouillard',
      rain: 'Pluie',
      heavy_rain: 'Forte pluie',
      sleet: 'Neige fondue',
      snow: 'Neige',
      thunder: 'Orage',
    },
  },
  de: {
    units: {
      days: ['Tag', 'Tage'],
      hours: ['Stunde', 'Stunden'],
      minutes: ['Minute', 'Minuten'],
      seconds: ['Sekunde', 'Sekunden'],
    },
    today: 'Heute',
    tomorrow: 'Morgen',
    allDay: 'ganztägig',
    noEvents: 'Keine Termine geplant',
    network: 'Netzwerk',
    password: 'Passwort',
    weather: {
      clear: 'Sonnig',
      clear_night: 'Klar',
      partly: 'Leicht bewölkt',
      partly_night: 'Leicht bewölkt',
      cloudy: 'Bewölkt',
      fog: 'Nebel',
      rain: 'Regen',
      heavy_rain: 'Starker Regen',
      sleet: 'Schneeregen',
      snow: 'Schnee',
      thunder: 'Gewitter',
    },
  },
  en: {
    units: {
      days: ['day', 'days'],
      hours: ['hour', 'hours'],
      minutes: ['minute', 'minutes'],
      seconds: ['second', 'seconds'],
    },
    today: 'Today',
    tomorrow: 'Tomorrow',
    allDay: 'all day',
    noEvents: 'No events planned',
    network: 'Network',
    password: 'Password',
    weather: {
      clear: 'Sunny',
      clear_night: 'Clear',
      partly: 'Partly cloudy',
      partly_night: 'Partly cloudy',
      cloudy: 'Cloudy',
      fog: 'Fog',
      rain: 'Rain',
      heavy_rain: 'Heavy rain',
      sleet: 'Sleet',
      snow: 'Snow',
      thunder: 'Thunderstorm',
    },
  },
};
