import { DataSource, MoreThan } from 'typeorm';

import { BaseRepository } from '../src/repositories/base.repository';

import { Post, User } from './entities';
import {
  captureSelects, createTestDataSource, seed, useMemoryCache,
} from './helpers';

const occurrences = (sql: string, part: string) => sql.split(part).length - 1;

describe('find()', () => {
  let dataSource: DataSource;
  let userRepo: BaseRepository<User>;
  let postRepo: BaseRepository<Post>;
  let seeded: Awaited<ReturnType<typeof seed>>;

  beforeEach(async () => {
    dataSource = await createTestDataSource();
    userRepo = new BaseRepository(dataSource.getRepository(User));
    postRepo = new BaseRepository(dataSource.getRepository(Post));
    seeded = await seed(dataSource);
  });

  describe('where', () => {
    it('applies each condition and parameter once', async () => {
      const { result, queries } = await captureSelects(() => userRepo.find({ where: { email: 'bob@example.com', age: 25 } }));

      expect(result.map(({ email }) => email)).toEqual(['bob@example.com']);
      expect(queries).toHaveLength(1);
      expect(occurrences(queries[0].sql, '"User"."email" =')).toBe(1);
      expect(occurrences(queries[0].sql, '"User"."age" =')).toBe(1);
      // The SQLite driver writes numbers into the SQL, so only strings show up as parameters.
      expect(queries[0].parameters).toEqual(['bob@example.com']);
    });

    it('applies an array where once', async () => {
      const { result, queries } = await captureSelects(() => userRepo.find({ where: [{ email: 'bob@example.com' }, { email: 'carol@example.com' }], order: { id: 'ASC' } }));

      expect(result.map(({ age }) => age)).toEqual([25, 40]);
      expect(queries[0].parameters).toEqual(['bob@example.com', 'carol@example.com']);
    });

    it('applies the where of a scope and of the call once each', async () => {
      const { result, queries } = await captureSelects(() => userRepo.createScopedBy({ email: MoreThan('b') }).find({ where: { email: 'carol@example.com' } }));

      expect(result.map(({ email }) => email)).toEqual(['carol@example.com']);
      expect(queries[0].parameters).toEqual(['b', 'carol@example.com']);
    });

    it('applies where once with take and a joined relation', async () => {
      const { result, queries } = await captureSelects(() => userRepo.find({
        where: { posts: { views: MoreThan(1) } },
        relations: { posts: true },
        relationLoadStrategy: 'join',
        order: { id: 'ASC' },
        take: 1,
      }));

      expect(result.map(({ email }) => email)).toEqual(['alice@example.com']);
      expect(result[0].posts).toHaveLength(2);
      // TypeORM pages the ids first, then loads the rows of that page.
      expect(queries).toHaveLength(2);
      expect(queries.map(({ sql }) => occurrences(sql, '."views" >'))).toEqual([1, 1]);
    });

    it('applies where once with wrapWithSubquery', async () => {
      const scoped = userRepo.createScoped({ where: { posts: { title: 'Alice post 1' } }, order: { id: 'ASC' } });
      const { result, queries } = await captureSelects(() => scoped.find({ where: { email: 'alice@example.com' }, wrapWithSubquery: true }));

      expect(result.map(({ email }) => email)).toEqual(['alice@example.com']);
      expect(queries).toHaveLength(1);
      expect(queries[0].sql).toContain('IN (SELECT');
      expect(queries[0].parameters).toEqual(['Alice post 1', 'alice@example.com']);
    });

    it('applies where once with responseCache, keyed by the SQL when there is no id', async () => {
      const cache = useMemoryCache(dataSource);

      try {
        const options = { where: { email: 'bob@example.com' }, relations: { posts: true }, responseCache: { ttl: 1000 } };
        const first = await captureSelects(() => userRepo.find(options));
        const second = await captureSelects(() => userRepo.find(options));
        const other = await userRepo.find({ ...options, where: { email: 'carol@example.com' } });

        expect(first.queries[0].parameters).toEqual(['bob@example.com']);
        expect(first.result[0].posts.map(({ title }) => title)).toEqual(['Bob post']);
        expect([...cache.entries.keys()][0]).toContain('PARAMETERS: ["bob@example.com"]');
        expect(second.queries.some(({ sql }) => sql.includes('"User"."email" ='))).toBe(false);
        expect(second.result.map(({ email }) => email)).toEqual(['bob@example.com']);
        expect(other.map(({ email }) => email)).toEqual(['carol@example.com']);
      } finally {
        cache.restore();
      }
    });

    it('still lets the call override a default where of the repository', async () => {
      const repo = new BaseRepository(dataSource.getRepository(User), undefined, { where: { age: 30 } });

      expect((await repo.find()).map(({ age }) => age)).toEqual([30]);
      expect((await repo.find({ where: { age: 25 } })).map(({ age }) => age)).toEqual([25]);
    });
  });

  describe('scope options', () => {
    it('do not leak from a call into the repository', async () => {
      await userRepo.find({ select: { id: true } });

      const user = await userRepo.findOneBy({ age: 25 });

      expect(user.email).toBe('bob@example.com');
    });

    it('do not leak from a scoped copy into its parent', async () => {
      const { withArchived } = userRepo;

      expect(withArchived.getScopeOptions().withDeleted).toBe(true);
      expect(userRepo.getScopeOptions().withDeleted).toBeUndefined();

      await userRepo.softDelete(seeded.users.alice.id);
      const [post] = await postRepo.find({ where: { views: 5 }, relations: { user: true } });

      expect(post.user).toBeNull();
    });
  });

  describe('soft-deleted relations', () => {
    const options = { where: { views: 5 }, relations: { user: true } };

    beforeEach(async () => {
      await userRepo.softDelete(seeded.users.alice.id);
    });

    it('are loaded by withArchived', async () => {
      const [post] = await postRepo.withArchived.find(options);

      expect(post.user?.email).toBe('alice@example.com');
    });

    it.each([
      ['the withArchived scope', () => postRepo.withArchived.find({ ...options, responseCache: { id: 'p', ttl: 1000 } })],
      ['the withDeleted option', () => postRepo.find({ ...options, withDeleted: true, responseCache: { id: 'p', ttl: 1000 } })],
    ])('are loaded with responseCache through %s', async (_, find) => {
      const cache = useMemoryCache(dataSource);

      try {
        const [post] = await find();

        expect(post.user?.email).toBe('alice@example.com');
      } finally {
        cache.restore();
      }
    });

    it.each([
      ['hidden without withArchived', () => postRepo, null],
      ['loaded with withArchived', () => postRepo.withArchived, 'alice@example.com'],
    ])('are %s when wrapWithSubquery is used', async (_, getRepo, expected) => {
      // The join on editor makes find() take the sub-query path.
      const scoped = getRepo().createScoped({ relations: { editor: true }, relationLoadStrategy: 'join' });

      expect(scoped.hasJoins()).toBe(true);

      const [post] = await scoped.find({ ...options, wrapWithSubquery: true });

      expect(post.user?.email ?? null).toBe(expected);
    });
  });
});
