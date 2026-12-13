-- AlterTable
ALTER TABLE "PaymentConnection" ADD COLUMN     "lastWebhookAt" TIMESTAMP(3),
ADD COLUMN     "webhookConfiguredAt" TIMESTAMP(3);
