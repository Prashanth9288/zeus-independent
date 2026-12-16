import type { Access, FieldAccess } from 'payload'

import { can } from '../access/roles'

// B-1.5: access for the evidence and pipeline tables. Nobody signed in reads any of them through the API.
export const signedInStaff: Access = ({ req }) => can(req.user?.role, 'catalogue:read')
export const catalogueWriters: Access = ({ req }) => can(req.user?.role, 'catalogue:write')
export const leadReaders: Access = ({ req }) => can(req.user?.role, 'lead:lookup')
export const ownerOnly: Access = ({ req }) => can(req.user?.role, 'users:manage')
export const rateWriters: Access = ({ req }) => can(req.user?.role, 'rates:write')
export const sourceWriters: Access = ({ req }) => can(req.user?.role, 'sources:write')
export const nobody: Access = () => false

// Facts are ticked verified by a person (owner or editor) after checking the source; the importer's own facts stay
// unverified (plan v2: imported facts are all marked unverified). For anyone else Payload keeps the stored value.
const person: FieldAccess = ({ req }) => can(req.user?.role, 'catalogue:write') && can(req.user?.role, 'admin:login')
export const peopleOnly: { create: FieldAccess; update: FieldAccess } = { create: person, update: person }
