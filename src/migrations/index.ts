import * as migration_20261216_161516_initial from './20261216_161516_initial';
import * as migration_20261217_031824_two_factor from './20261217_031824_two_factor';

export const migrations = [
  {
    up: migration_20261216_161516_initial.up,
    down: migration_20261216_161516_initial.down,
    name: '20261216_161516_initial',
  },
  {
    up: migration_20261217_031824_two_factor.up,
    down: migration_20261217_031824_two_factor.down,
    name: '20261217_031824_two_factor'
  },
];
