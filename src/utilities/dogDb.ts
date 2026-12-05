import pg from 'pg'

let pool: pg.Pool | null = null

/** Pooled connection to the dog-api-etl breed database (DATABASE_URL). */
export const dogDb = (): pg.Pool => {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL
    if (!connectionString) throw new Error('DATABASE_URL is not set')
    pool = new pg.Pool({ connectionString, max: 3 })
  }
  return pool
}

export const dogQuery = async <T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> => {
  const result = await dogDb().query<T>(text, params)
  return result.rows
}
