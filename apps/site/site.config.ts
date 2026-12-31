import type { SiteDetails } from './src/fill';

/**
 * What only the owner knows. While something is null, the website says so in that place and asks
 * search engines to stay away. Everything here is public. See docs/WEBSITE.md.
 */
export const details: SiteDetails = {
  /** Address of the website, such as https://www.voorbeeld.be, without a slash at the end. */
  url: null,
  /** Address of the dashboard, for the link "Inloggen". */
  dashboardUrl: null,
  /** Where a request for a demo goes. */
  email: null,
  /** Optional, as people should dial it. */
  phone: null,
  /** Belgian law asks for the name, the address and the enterprise number on a website. */
  company: null,
  address: null,
  enterpriseNumber: null,
};
