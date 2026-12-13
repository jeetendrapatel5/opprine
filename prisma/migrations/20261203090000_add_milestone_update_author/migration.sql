ALTER TABLE "MilestoneUpdate" ADD COLUMN "authorId" TEXT;

ALTER TABLE "MilestoneUpdate" ADD CONSTRAINT "MilestoneUpdate_authorId_fkey"
  FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
