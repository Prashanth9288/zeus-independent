import { describe, expect, it } from 'vitest'

import { OWNER_PRESENT_SWITCH, sourceDatabaseProblems } from '@/lib/source-database'

// B-2.13, B-1.14, B-3.8: a script that reads a whole database (the model-group proposal, the backup proof, the backup
// job) runs here only against a database on this computer. Any other host, the real Render database included, is
// refused unless the owner-only switch is given, and that switch stays off until the owner is present (AP-6).
// Made-up test addresses only.
const local = 'postgres://zi_app:pw@127.0.0.1:5432/zi_dev'

describe('sourceDatabaseProblems', () => {
  it('accepts a database on this computer', () => {
    expect(sourceDatabaseProblems(local, [])).toEqual([])
    expect(sourceDatabaseProblems('postgresql://zi_app:pw@localhost/zi_dev', [])).toEqual([])
    expect(sourceDatabaseProblems('postgres://zi_app:pw@[::1]:5432/zi_dev', [])).toEqual([])
  })

  it('refuses any other host without the owner-only switch', () => {
    for (const host of ['dpg-abc123-a.singapore-postgres.render.com', 'db.example.com', '10.0.0.5', '127.0.0.2', 'localhost.example.com']) {
      const problems = sourceDatabaseProblems(`postgres://zi_app:pw@${host}:5432/zi_dev?sslmode=require`, [])
      expect(problems).toHaveLength(1)
      expect(problems[0]).toContain(OWNER_PRESENT_SWITCH)
    }
  })

  it('accepts another host only with the owner-only switch', () => {
    const real = 'postgres://zi_app:pw@dpg-abc123-a.singapore-postgres.render.com:5432/zi_dev?sslmode=require'
    expect(sourceDatabaseProblems(real, [OWNER_PRESENT_SWITCH])).toEqual([])
  })

  it('refuses a missing or unreadable address, and a host passed in the settings after ?', () => {
    expect(sourceDatabaseProblems(undefined, [])).toEqual(['DATABASE_URL is missing'])
    expect(sourceDatabaseProblems('not an address', [])).toEqual(['DATABASE_URL is not a readable database address'])
    expect(sourceDatabaseProblems('mysql://u:p@127.0.0.1/x', [])).toEqual(['DATABASE_URL must start with postgres://'])
    // The driver lets ?host= override the host in the address, which would move the run to another server.
    expect(sourceDatabaseProblems(`${local}?host=db.example.com`, [])).toEqual(['DATABASE_URL may set nothing but sslmode after ?'])
  })

  it('never repeats the address or its password in a message', () => {
    const problems = sourceDatabaseProblems('postgres://zi_app:secret-pw@db.example.com/zi_dev', [])
    expect(problems.join(' ')).not.toContain('secret-pw')
    expect(problems.join(' ')).not.toContain('db.example.com')
  })

  it('does not take the switch from a look-alike argument', () => {
    const other = 'postgres://zi_app:pw@db.example.com/zi_dev'
    expect(sourceDatabaseProblems(other, [`${OWNER_PRESENT_SWITCH}=yes`])).toHaveLength(1)
    expect(sourceDatabaseProblems(other, [`--x${OWNER_PRESENT_SWITCH}`])).toHaveLength(1)
  })
})
