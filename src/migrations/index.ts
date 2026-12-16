import * as migration_20261216_161516_initial from './20261216_161516_initial';

export const migrations = [
  {
    up: migration_20261216_161516_initial.up,
    down: migration_20261216_161516_initial.down,
    name: '20261216_161516_initial'
  },
];
