import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { SqljsQueryRunner } from 'typeorm/driver/sqljs/SqljsQueryRunner';
import { Post, Tag, User } from './entities';

let sharedDataSource: DataSource | null = null;

export async function getTestDataSource(): Promise<DataSource> {
  if (sharedDataSource && sharedDataSource.isInitialized) {
    return sharedDataSource;
  }

  sharedDataSource = new DataSource({
    type: 'sqljs',
    autoSave: false,
    synchronize: true,
    dropSchema: true,
    entities: [User, Post, Tag],
    cache: {
      type: 'database',
      tableName: 'query_result_cache',
    },
    logging: false,
  });

  await sharedDataSource.initialize();

  return sharedDataSource;
}

export async function resetSchema(dataSource: DataSource) {
  await dataSource.synchronize(true);
}

// Back-compat for existing spec files
export async function createTestDataSource(): Promise<DataSource> {
  const ds = await getTestDataSource();
  await resetSchema(ds);

  return ds;
}

export async function seed(dataSource: DataSource) {
  const userRepo = dataSource.getRepository(User);
  const postRepo = dataSource.getRepository(Post);
  const tagRepo = dataSource.getRepository(Tag);

  const [redTag, blueTag, greenTag] = await tagRepo.save([
    { label: 'red' },
    { label: 'blue' },
    { label: 'green' },
  ] as any);

  const alice = await userRepo.save({ email: 'alice@example.com', age: 30, tags: [redTag, blueTag] } as any);
  const bob = await userRepo.save({ email: 'bob@example.com', age: 25, tags: [blueTag] } as any);
  const carol = await userRepo.save({ email: 'carol@example.com', age: 40, tags: [] } as any);

  await postRepo.save([
    { title: 'Alice post 1', views: 5, user: alice },
    { title: 'Alice post 2', views: 12, user: alice },
    { title: 'Bob post', views: 3, user: bob },
  ] as any);

  return {
    users: { alice, bob, carol },
    tags: { red: redTag, blue: blueTag, green: greenTag },
  };
}

export type TCapturedQuery = { sql: string; parameters: any[] };

/** Runs `handler` and returns its result with every SELECT sent to the database meanwhile. */
export async function captureSelects<T>(handler: () => Promise<T>): Promise<{ result: T; queries: TCapturedQuery[] }> {
  const spy = jest.spyOn(SqljsQueryRunner.prototype, 'query');

  try {
    const result = await handler();
    const queries = spy.mock.calls
      .map(([sql, parameters]) => ({ sql, parameters: <any[]>(parameters ?? []) }))
      .filter(({ sql }) => sql.startsWith('SELECT'));

    return { result, queries };
  } finally {
    spy.mockRestore();
  }
}

/** Replaces the data source's result cache with an in-memory one until `restore` is called. */
export function useMemoryCache(dataSource: DataSource) {
  const original = dataSource.queryResultCache;
  const entries = new Map<string, any>();

  Object.assign(dataSource, {
    queryResultCache: {
      getFromCache: async ({ identifier }: any) => entries.get(identifier),
      isExpired: ({ time, duration }: any) => time + duration < Date.now(),
      storeInCache: async (options: any) => {
        entries.set(options.identifier, options);
      },
    },
  });

  return { entries, restore: () => Object.assign(dataSource, { queryResultCache: original }) };
}
