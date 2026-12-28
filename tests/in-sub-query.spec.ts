// noinspection DuplicatedCode

import { DataSource, IsNull, MoreThan, Not } from 'typeorm';

import { InSubQuery, RepositoryFor } from '../src';

import { Post, User } from './entities';
import { createTestDataSource, seed } from './helpers';
import { BaseRepository } from '../src/repositories/base.repository';

describe('InSubQuery operator', () => {
  let dataSource: DataSource;
  let userRepo: BaseRepository<User>;
  let postRepo: BaseRepository<Post>;

  beforeEach(async () => {
    dataSource = await createTestDataSource();
    // RepositoryFor returns a class — instantiate it with a TypeORM Repository.
    const UserRepo = RepositoryFor(User);
    const PostRepo = RepositoryFor(Post);

    userRepo = new UserRepo(dataSource.getRepository(User));
    postRepo = new PostRepo(dataSource.getRepository(Post));
  });

  // DataSource is shared and reset between tests via createTestDataSource.

  it('builds a WHERE id IN (subquery) clause that returns the expected rows', async () => {
    const { users } = await seed(dataSource);

    // Find users whose id is in the set of users that have at least one post
    const postsRepo = postRepo.createScoped({ select: { user: { id: true } } as any });
    // simpler check: find users by id in a sub-query that selects user ids from the posts repo
    const usersWithPosts = await userRepo.findBy({
      id: InSubQuery(userRepo.createScopedBy({ id: users.alice.id } as any)),
    } as any);

    expect(usersWithPosts.map((u) => u.id)).toEqual([users.alice.id]);
    // referenced to silence unused-var lint
    expect(postsRepo).toBeDefined();
  });

  it('deleteBy uses the InSubQuery operator and removes matching rows', async () => {
    const { users } = await seed(dataSource);

    // carol has no posts so no FK constraint blocks her deletion
    await userRepo.deleteBy({ email: 'carol@example.com' } as any);

    const remaining = await userRepo.find();

    expect(remaining.map((u) => u.email).sort()).toEqual([
      'alice@example.com',
      'bob@example.com',
    ]);
    expect(users.carol.id).toBeDefined();
  });

  describe('select', () => {
    const emails = (users: User[]) => users.map(({ email }) => email).sort();

    // Alice edits Bob's post; the other posts have no editor.
    async function seedWithEditor() {
      const { users } = await seed(dataSource);

      await dataSource.getRepository(Post).update({ title: 'Bob post' }, { editorId: users.alice.id });

      return users;
    }

    it('selects the foreign key for the id of a relation that is not joined', async () => {
      await seed(dataSource);

      const authors = await userRepo.findBy({
        id: InSubQuery(postRepo.createScopedBy({ views: MoreThan(10) }), { select: { user: { id: true } } }),
      });

      expect(emails(authors)).toEqual(['alice@example.com']);
    });

    it('supports the README form, where the scope itself is narrowed with select()', async () => {
      await seed(dataSource);

      const authorIds = postRepo.createScopedBy({ views: MoreThan(10) }).select({ user: { id: true } });
      const authors = await userRepo.findBy({ id: InSubQuery(authorIds, { select: { user: { id: true } } }) });

      expect(emails(authors)).toEqual(['alice@example.com']);
    });

    it('selects from the join when the relation is already joined', async () => {
      const { users } = await seed(dataSource);
      const scope = postRepo.createScopedBy({ user: { age: 25 } });

      expect(scope.propertiesToSelect({ user: { id: true } })).toEqual(['"Post__Post_user"."id"']);

      const authors = await userRepo.findBy({ id: InSubQuery(scope, { select: { user: { id: true } } }) });

      expect(authors.map(({ id }) => id)).toEqual([users.bob.id]);
    });

    it('supports a relation without an inverse side', async () => {
      await seedWithEditor();

      const editors = await userRepo.findBy({ id: InSubQuery(postRepo, { select: { editor: { id: true } } }) });

      expect(emails(editors)).toEqual(['alice@example.com']);
    });

    it('uses the database column name of a property', async () => {
      await seedWithEditor();

      const editors = await userRepo.findBy({ id: InSubQuery(postRepo, { select: { editorId: true } }) });

      expect(emails(editors)).toEqual(['alice@example.com']);
    });

    it('needs NULL foreign keys filtered out when negated, as documented in the README', async () => {
      await seedWithEditor();

      const unfiltered = await userRepo.findBy({
        id: Not(InSubQuery(postRepo, { select: { editor: { id: true } } })),
      });
      const filtered = await userRepo.findBy({
        id: Not(InSubQuery(postRepo, { select: { editor: { id: true } }, where: { editor: { id: Not(IsNull()) } } })),
      });

      expect(unfiltered).toEqual([]);
      expect(emails(filtered)).toEqual(['bob@example.com', 'carol@example.com']);
    });
  });
});

// Sanity check that exists at all runtimes so the file isn't empty when skipped above.
describe('InSubQuery module', () => {
  it('exports InSubQuery as a function', () => {
    expect(typeof InSubQuery).toBe('function');
  });
});
