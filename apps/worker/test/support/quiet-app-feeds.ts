import { AppFeeds } from '../../src/apps/app-feeds.js';

// All test files share one database and most of them start a whole worker. Its timer would take the
// feeds that `app-feeds.int-spec.ts` is counting. Not a spy, because a test may restore those.
AppFeeds.prototype.onApplicationBootstrap = () => undefined;
