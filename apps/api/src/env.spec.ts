import { expect, it } from 'vitest';
import { apiEnvSchema } from './env.js';

const valid = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@localhost/d',
  REDIS_URL: 'redis://localhost',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'eu-west-1',
  S3_BUCKET: 'media',
  S3_ACCESS_KEY: 'key',
  S3_SECRET_KEY: 'secret',
  WEB_ORIGIN: 'https://app.example.com/',
  SMTP_URL: 'smtps://mail.example.com',
  MFA_SECRET_KEY: 'x'.repeat(32),
  MAIL_FROM: 'no-reply@example.com',
  MANIFEST_SIGNING_SECRET: 'x'.repeat(32),
};

it('reduces WEB_ORIGIN to the form that browsers send', () => {
  expect(apiEnvSchema.parse(valid).WEB_ORIGIN).toBe('https://app.example.com');
});

it('refuses a dashboard without https in production, where cookies must be Secure', () => {
  const insecure = { ...valid, WEB_ORIGIN: 'http://app.example.com' };
  expect(apiEnvSchema.safeParse(insecure).success).toBe(false);
  expect(apiEnvSchema.safeParse({ ...insecure, NODE_ENV: 'development' }).success).toBe(true);
});

it('has no AI without a key, and a limit for each customer', () => {
  expect(apiEnvSchema.parse(valid)).toMatchObject({ AI_MONTHLY_REQUESTS: 200 });
  expect(apiEnvSchema.safeParse({ ...valid, AI_MONTHLY_REQUESTS: '-1' }).success).toBe(false);
});
