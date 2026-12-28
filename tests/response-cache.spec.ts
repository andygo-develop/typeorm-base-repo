import { DataSource } from 'typeorm';

import { BaseRepository } from '../src/repositories/base.repository';

import { Post, User } from './entities';
import { createTestDataSource, seed } from './helpers';

// Uses TypeORM's own database cache, which the test data source is configured with.
describe('responseCache with the database cache', () => {
  const ttl = 60_000;
  let dataSource: DataSource;
  let userRepo: BaseRepository<User>;
  let postRepo: BaseRepository<Post>;

  beforeEach(async () => {
    dataSource = await createTestDataSource();
    userRepo = new BaseRepository(dataSource.getRepository(User));
    postRepo = new BaseRepository(dataSource.getRepository(Post));
    await seed(dataSource);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const cacheRows = (identifier: string) => dataSource
    .createQueryBuilder()
    .select()
    .from('query_result_cache', 'cache')
    .where('cache.identifier = :identifier', { identifier })
    .getRawMany();

  it.each([['with an id', { id: 'bob', ttl }], ['without an id', { ttl }]])('returns the stored result until it expires, %s', async (_, responseCache) => {
    const find = async () => (await userRepo.find({ where: { email: 'bob@example.com' }, responseCache })).map(({ age }) => age);

    expect(await find()).toEqual([25]);
    await userRepo.update({ email: 'bob@example.com' }, { age: 26 });
    expect(await find()).toEqual([25]);
  });

  it('refreshes an expired entry in place', async () => {
    const find = async () => (await userRepo.find({ where: { email: 'bob@example.com' }, responseCache: { id: 'bob', ttl } })).map(({ age }) => age);

    await find();
    await userRepo.update({ email: 'bob@example.com' }, { age: 26 });

    const later = Date.now() + ttl + 1000;

    jest.spyOn(Date, 'now').mockReturnValue(later);

    expect(await find()).toEqual([26]);
    expect(await cacheRows('bob')).toHaveLength(1);

    await userRepo.update({ email: 'bob@example.com' }, { age: 27 });
    expect(await find()).toEqual([26]);
  });

  it('expires a relation on its own ttl', async () => {
    const find = async () => {
      const [user] = await userRepo.find({
        where: { email: 'bob@example.com' },
        relations: { posts: true },
        responseCache: { id: 'bob', ttl, relations: { posts: { id: 'bob:posts', ttl: 1000 } } },
      });

      return [user.age, user.posts[0].title];
    };

    expect(await find()).toEqual([25, 'Bob post']);
    await userRepo.update({ email: 'bob@example.com' }, { age: 26 });
    await postRepo.update({ title: 'Bob post' }, { title: 'Edited' });
    expect(await find()).toEqual([25, 'Bob post']);

    const later = Date.now() + 5000;

    jest.spyOn(Date, 'now').mockReturnValue(later);

    expect(await find()).toEqual([25, 'Edited']);
  });

  it('works with findAndCount', async () => {
    const options = { where: { email: 'bob@example.com' }, responseCache: { id: 'page', ttl } };

    await userRepo.findAndCount(options);
    await userRepo.softDelete({ email: 'bob@example.com' });

    const [users, total] = await userRepo.findAndCount(options);

    expect(users.map(({ age }) => age)).toEqual([25]);
    expect(total).toBe(1);
  });

  describe('dates', () => {
    const find = async () => {
      const [user] = await userRepo.find({
        where: { age: 25 },
        relations: { posts: true },
        responseCache: { id: 'bob', ttl, relations: { posts: { id: 'bob:posts', ttl } } },
      });

      return user;
    };

    it('are the same on a hit as on a miss, also in relations', async () => {
      const miss = await find();
      const hit = await find();

      expect(miss.createdAt).toBeInstanceOf(Date);
      expect(hit.createdAt).toEqual(miss.createdAt);
      expect(hit.posts[0].createdAt).toBeInstanceOf(Date);
      expect(hit.posts[0].createdAt).toEqual(miss.posts[0].createdAt);
      expect(hit.deletedAt).toBeNull();
    });

    it('leave strings that look like dates alone', async () => {
      await userRepo.update({ age: 25 }, { email: '2026-01-02T03:04:05.000Z' });
      await find();

      expect((await find()).email).toBe('2026-01-02T03:04:05.000Z');
    });

    it('do not prevent reading entries stored by earlier versions', async () => {
      await dataSource.queryResultCache.storeInCache({
        identifier: 'bob',
        query: 'bob',
        time: Date.now(),
        duration: ttl,
        result: JSON.stringify([{ id: 2, email: 'old@example.com', createdAt: '2026-01-02T03:04:05.000Z' }]),
      }, undefined);

      const user = await find();

      expect(user.email).toBe('old@example.com');
      expect(user.createdAt).toBe('2026-01-02T03:04:05.000Z');
    });
  });
});
