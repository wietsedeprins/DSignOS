import { z } from 'zod';
import { idSchema, nameSchema } from './common.js';

export const MAX_FOLDERS = 500;
/** How deep folders can be in each other. */
export const MAX_FOLDER_DEPTH = 5;

/** A place for media. An item is in one folder at most, and labels work across all of them. */
export const mediaFolderSchema = z.object({
  id: idSchema,
  name: z.string(),
  parentId: idSchema.nullable(),
  /** Directly in it, without what is archived. */
  mediaCount: z.number().int(),
});
export type MediaFolder = z.infer<typeof mediaFolderSchema>;

export const mediaFoldersSchema = z.array(mediaFolderSchema);

export const saveMediaFolderSchema = z.strictObject({
  name: nameSchema,
  parentId: idSchema.nullable(),
});
export type SaveMediaFolder = z.infer<typeof saveMediaFolderSchema>;
