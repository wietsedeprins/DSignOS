import { monthAt, planOf } from '@dsignos/billing';
import { type Feature, FEATURE_NOT_IN_PLAN, featureSchema } from '@dsignos/contracts';
import type { Database } from '@dsignos/database';
import { CodedException } from '@dsignos/server-kit';
import { HttpStatus } from '@nestjs/common';

/**
 * What a customer can use now: what is in its plan, and what staff gave on top of that. Without a
 * subscription that is everything, for who is still trying things out (ADR-099).
 */
export async function featuresOf(db: Database, tenantId: string): Promise<Feature[]> {
  const plan = await planOf(db, tenantId, monthAt(new Date()));
  if (!plan) return featureSchema.options;
  const { extraFeatures } = await db.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { extraFeatures: true },
  });
  return featureSchema.options.filter((it) => [...plan.features, ...extraFeatures].includes(it));
}

/**
 * Refuses to add or change something that is not in the plan. What is there already stays, keeps
 * playing and can be deleted, so a smaller plan never makes a screen go dark.
 */
export async function requireFeatures(
  db: Database,
  tenantId: string,
  needed: Feature[],
): Promise<void> {
  if (needed.length === 0) return;
  const allowed = await featuresOf(db, tenantId);
  const missing = needed.filter((feature) => !allowed.includes(feature));
  if (missing.length === 0) return;
  throw new CodedException(
    FEATURE_NOT_IN_PLAN,
    `The subscription of this organisation does not include: ${missing.join(', ')}.`,
    HttpStatus.FORBIDDEN,
  );
}
