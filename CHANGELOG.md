# Changelog

## 4.2.0

### Behaviour changes

- `withArchived` and `archivedOnly` (and any scope created with `withDeleted: true`) now also apply to
  relations loaded by `find()`. A soft-deleted many-to-one relation that used to be `null` is now loaded,
  as it already was with `find({ withDeleted: true })`. One-to-many relations still omit soft-deleted rows
  with the default `query` loading strategy, which is how TypeORM behaves.
- Options passed to one call or scope no longer leak into the repository. For example,
  `find({ select: { id: true } })` used to make every later `find()` on that repository return only `id`.

### Fixes

- `find()` no longer repeats each `where` condition and parameter in the SQL. Repositories created with a
  default `where` in their scope options keep the old SQL when a call passes its own `where`.
  **Response cache:** entries without an explicit `id` are keyed by the SQL text, so those for queries with a
  `where` miss once after the upgrade.
- `find()` with `responseCache` works with TypeORM's built-in database cache. It used to fail because the
  required `query` column was not set, and expired entries were never refreshed.
- Dates in results cached by `find()` with `responseCache` stay `Date` objects. They used to come back as
  strings on a cache hit. Entries stored by earlier versions still return strings until they expire.
  **Shared caches:** 4.1.0 and older read a date stored by this version as an object, so avoid running both
  versions against the same cache, or clear it if you roll back.
- With `responseCache`, relations now respect `withDeleted`.
- `InSubQuery` can select the id of a many-to-one relation (`select: { user: { id: true } }`). It reads the
  foreign key; see the README for the effect on `Not(InSubQuery(...))`.
- `InSubQuery` no longer throws for a relation without an inverse side.
- `InSubQuery` uses the database column name when it differs from the property name.
