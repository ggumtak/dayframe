import { memo, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { ConfirmBody } from '@/components/ConfirmSheet';
import { Button, Sheet, Txt } from '@/components/ui';
import { claimedAccountId } from '@/data/client';
import { useSession } from '@/data/session';
import { showToast } from '@/lib/toast';
import { space } from '@/theme';

import { onExternalChange } from './events';
import { retryPendingQuickAdds } from './render';
import {
  claimAdds, discardUnclaimedAdds, type PendingQuickAdd, readPendingAdds, restoreUnclaimedAdds, unclaimedAdds,
} from './store';
import { unclaimedCopy as copy } from './unclaimedCopy';

/**
 * Widget quick adds typed while signed out, or in app 3.6.0 or older, have no account. They are never sent on their own:
 * this asks once per visit, with a count only, since the text may be someone else's. Closing it keeps them.
 */
export const UnclaimedAdds = memo(function UnclaimedAdds() {
  const { account } = useSession();
  const owner = account?.id;
  const [adds, setAdds] = useState<PendingQuickAdd[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () => { void unclaimedAdds().then((found) => { if (active) setAdds(found); }); };
    load();
    const stop = onExternalChange(load);
    return () => {
      active = false;
      stop();
    };
  }, [owner]);
  if (!owner || (!adds.length && !open)) return null;

  const ids = new Set(adds.map((item) => item.id));
  const settle = async (save: () => Promise<void>) => {
    setOpen(false);
    if (owner !== claimedAccountId()) return false;
    try {
      await save();
    } catch {
      showToast(copy.failed, { tone: 'error' });
      return false;
    }
    setAdds([]);
    return true;
  };
  const add = async () => {
    if (!await settle(() => claimAdds(owner, ids))) return;
    // A retry already under way read the queue before the claim, so the second call is the one that sends them.
    await retryPendingQuickAdds().catch(() => {});
    await retryPendingQuickAdds().catch(() => {});
    if ((await readPendingAdds()).some((item) => ids.has(item.id) && !item.created)) showToast(copy.later, { why: 'background' });
  };
  const discard = async () => {
    if (!await settle(() => discardUnclaimedAdds(ids))) return;
    showToast(copy.discarded, {
      actionLabel: copy.undo,
      onAction: () => {
        void restoreUnclaimedAdds(adds).then(() => setAdds(adds), () => showToast(copy.failed, { tone: 'error' }));
      },
    });
  };

  return (
    <>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)}
        style={{ paddingHorizontal: space.md, minHeight: 48, justifyContent: 'center' }}>
        <Txt variant="small" tone="muted">{copy.left(adds.length)} <Txt variant="smallStrong" tone="accent">{copy.open}</Txt></Txt>
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)}>
        <ConfirmBody title={copy.title} message={copy.message(adds.length, account.email)} />
        <View style={{ flexShrink: 0, gap: space.sm }}>
          <Button label={copy.add} kind="primary" onPress={() => { void add(); }} />
          <Button label={copy.discard} kind="secondary" onPress={() => { void discard(); }} />
        </View>
      </Sheet>
    </>
  );
});
