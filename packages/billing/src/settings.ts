import { type BillingSettings, billingSettingsSchema } from '@dsignos/contracts';
import type { Database } from '@dsignos/database';

const ID = { id: 1 };
const FIELDS = {
  ...{ autoSend: true, autoSendDay: true, reminders: true, reminderDays: true },
  mentionCosts: true,
};

/** The migration made the row. */
export async function readBillingSettings(db: Database): Promise<BillingSettings> {
  const row = await db.billingSettings.findUniqueOrThrow({ where: ID, select: FIELDS });
  return billingSettingsSchema.parse(row);
}

export async function saveBillingSettings(db: Database, data: BillingSettings): Promise<void> {
  await db.billingSettings.update({ where: ID, data });
}
