
const { Client } = require('pg');

async function testConnection() {
    const client = new Client({
        connectionString: process.env.DATABASE_URL,
        connectionTimeoutMillis: 15000,
    });

    try {
        await client.connect();

        console.log('DATABASE CONNECTION SUCCESSFUL');

        const result = await client.query(`
      SELECT
        current_database() AS database,
        current_schema() AS schema,
        version() AS postgres_version
    `);

        console.log(result.rows[0]);
    } catch (error) {
        console.error('DATABASE CONNECTION FAILED');

        console.error({
            name: error.name,
            code: error.code,
            message: error.message,
        });

        process.exitCode = 1;
    } finally {
        await client.end().catch(() => { });
    }
}

testConnection();
