/**
 * Checks that the project can connect to PostgreSQL with DATABASE_URL from .env,
 * and explains what to fix if it can't.
 *
 *   npm run db:check
 *
 * Never prints the password.
 */
import { PrismaClient } from "@prisma/client";

try {
  process.loadEnvFile(".env");
} catch {
  console.error("✗ Could not read .env. Run this from the project folder.");
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("✗ DATABASE_URL is missing from .env.");
  process.exit(1);
}

let where = "the database";
try {
  const parsed = new URL(url);
  where = `database "${parsed.pathname.slice(1)}" as user "${decodeURIComponent(parsed.username)}" at ${parsed.hostname}:${parsed.port || 5432}`;
} catch {
  console.error("✗ DATABASE_URL is not a valid address. Expected: postgresql://USER:PASSWORD@localhost:5432/DATABASE");
  process.exit(1);
}

// Hosted databases can take longer than Prisma's default 5 seconds to answer. Without
// this, a wrong password is reported as "can't reach database server".
const checkUrl = new URL(url);
if (!checkUrl.searchParams.has("connect_timeout")) checkUrl.searchParams.set("connect_timeout", "30");
const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(checkUrl.hostname);

const prisma = new PrismaClient({ datasources: { db: { url: checkUrl.toString() } } });
try {
  const [tours, users, bookings] = await Promise.all([prisma.tour.count(), prisma.user.count(), prisma.booking.count()]);
  console.log(`✓ Connected to ${where}`);
  console.log(`  ${tours} tours, ${users} users, ${bookings} bookings`);
} catch (error) {
  const message = String(error?.message ?? error);
  console.error(`✗ Could not connect to ${where}\n`);
  if (/Authentication failed|password authentication failed|credentials .* are not valid/i.test(message)) {
    console.error("  The password in .env doesn't match PostgreSQL's password.");
    console.error("  Fix: put the correct password in .env (DATABASE_URL), or change PostgreSQL's password to match");
    console.error("  (local: psql \\password postgres; hosted: the provider's dashboard). Special characters like @ # % / : must be URL-encoded.");
  } else if (/Can't reach database server|ECONNREFUSED|connect ETIMEDOUT/i.test(message)) {
    if (isLocal) {
      console.error("  PostgreSQL isn't running or isn't on that port.");
      console.error("  Fix: start the \"postgresql-x64-16\" service (Windows: Services app), then try again.");
    } else {
      console.error("  The hosted database didn't answer. Check the host and port, and that the project isn't paused.");
    }
  } else if (/does not exist/i.test(message)) {
    console.error("  The database or a table doesn't exist yet.");
    console.error("  Fix: create the database, then run: npx prisma db push");
  } else {
    console.error("  " + message.split("\n").filter(Boolean).slice(-3).join("\n  "));
  }
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
