import * as migration_20261216_161516_initial from './20261216_161516_initial';
import * as migration_20261217_031824_two_factor from './20261217_031824_two_factor';
import * as migration_20261223_080932_leads_quote from './20261223_080932_leads_quote';
import * as migration_20261224_063810_link_checks from './20261224_063810_link_checks';
import * as migration_20261224_120029_lookup_log from './20261224_120029_lookup_log';
import * as migration_20261226_062805_alert_contacts from './20261226_062805_alert_contacts';

export const migrations = [
  {
    up: migration_20261216_161516_initial.up,
    down: migration_20261216_161516_initial.down,
    name: '20261216_161516_initial',
  },
  {
    up: migration_20261217_031824_two_factor.up,
    down: migration_20261217_031824_two_factor.down,
    name: '20261217_031824_two_factor',
  },
  {
    up: migration_20261223_080932_leads_quote.up,
    down: migration_20261223_080932_leads_quote.down,
    name: '20261223_080932_leads_quote',
  },
  {
    up: migration_20261224_063810_link_checks.up,
    down: migration_20261224_063810_link_checks.down,
    name: '20261224_063810_link_checks',
  },
  {
    up: migration_20261224_120029_lookup_log.up,
    down: migration_20261224_120029_lookup_log.down,
    name: '20261224_120029_lookup_log',
  },
  {
    up: migration_20261226_062805_alert_contacts.up,
    down: migration_20261226_062805_alert_contacts.down,
    name: '20261226_062805_alert_contacts'
  },
];
