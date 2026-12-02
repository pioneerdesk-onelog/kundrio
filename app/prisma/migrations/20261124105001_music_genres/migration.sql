-- AlterTable
ALTER TABLE "MusicTrack" ADD COLUMN     "genres" TEXT[] DEFAULT ARRAY[]::TEXT[];
