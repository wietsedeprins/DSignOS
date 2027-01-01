import type { SiteDetails } from './src/fill';

/**
 * What only the owner knows. While something is null, the website says so in that place and asks
 * search engines to stay away. Everything here is public. See docs/WEBSITE.md.
 */
export const details: SiteDetails = {
  /**
   * Address of the website, such as https://www.voorbeeld.be, without a slash at the end.
   * This one is for now: change it before the last missing detail opens the site to search engines.
   */
  url: 'https://dsignos.int.duatlonhalle.be',
  /** Address of the dashboard, for the link "Inloggen". This one is for now: it only opens on the owner's network. */
  dashboardUrl: 'https://dsignos-app.int.duatlonhalle.be',
  /** Where a request for a demo goes. */
  email: 'wietse@omewiet.be',
  /** Optional, as people should dial it. */
  phone: null,
  /** Belgian law asks for the name, the address and the enterprise number on a website. */
  company: 'omewiet bv',
  address: 'Bergensesteenweg 340, 1500 Halle',
  // The company is still being founded, so there is no number yet.
  enterpriseNumber: null,
};
