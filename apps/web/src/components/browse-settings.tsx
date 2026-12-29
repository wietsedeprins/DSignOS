'use client';

import { type BrowseApp, MAX_PAGES } from '@dsignos/contracts';
import { Amount, Check, Choice, type Of, Title } from './app-form';
import { BrowseView } from './app-view';
import { CategoryChoice } from './menu-settings';
import { useMedia } from './media-data';
import { MediaList } from './media-list';

export function CatalogSettings({ settings, set }: Of<'catalog'>) {
  const { title, categoryIds, showPrices, showAllergens, soldOut } = settings;
  return (
    <>
      <Title value={title} set={set} hint="Bijvoorbeeld: Kijk rond in onze winkel." />
      <CategoryChoice value={categoryIds} onChange={(ids) => set({ categoryIds: ids })} />
      <Check label="Prijzen tonen" value={showPrices} onChange={(on) => set({ showPrices: on })} />
      <Check
        label="Allergenen tonen"
        value={showAllergens}
        onChange={(on) => set({ showAllergens: on })}
      />
      <Choice
        label="Wat uitverkocht is"
        value={soldOut}
        options={[
          ['strike', 'Tonen als uitverkocht'],
          ['hide', 'Weglaten'],
        ]}
        onChange={(value) => set({ soldOut: value })}
      />
    </>
  );
}

export function AlbumSettings({ settings: { mediaIds, autoSeconds }, set }: Of<'album'>) {
  return (
    <>
      <MediaList
        kind="image"
        value={mediaIds}
        max={MAX_PAGES}
        label="Bladzijden"
        empty="Kies hieronder de afbeeldingen. Een pdf of presentatie die je uploadt, wordt één afbeelding per bladzijde."
        onChange={(ids) => set({ mediaIds: ids })}
      />
      <Amount
        label="Vanzelf omslaan na zoveel seconden"
        value={autoSeconds}
        min={0}
        max={3_600}
        hint="Zolang niemand het scherm aanraakt. 0 is nooit."
        onChange={(value) => set({ autoSeconds: value })}
      />
    </>
  );
}

/** Works like on a touch screen. Small pictures are enough here. */
export function BrowsePreview({ app }: { app: BrowseApp }) {
  const media = useMedia(app.type === 'album' ? app.settings.mediaIds : []);
  const pictures = [...(media?.values() ?? [])].flatMap(({ id, thumbnailUrl }) =>
    thumbnailUrl ? [{ mediaId: id, url: thumbnailUrl }] : [],
  );
  return <BrowseView app={app} pictures={pictures} empty="Er is nu niets te tonen." />;
}
