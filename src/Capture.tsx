/**
 * Capture.
 *
 * This screen is competing with typing a line into Google Keep, so it is one
 * field, one button, and it stays open for the next word. A captured word goes
 * in bare and is held out of review until a generation pass gives it senses;
 * nothing here blocks on that.
 *
 * The one thing that does stop a save is the word already being there. That is
 * checked against the cached corpus as you type, so it works with no network.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookCheck, Check, Plus, RotateCcw, TriangleAlert } from 'lucide-react';
import { findMatches, type ExistingEntry, type Match } from '../shared/dedup';
import { archiveEntry, captureEntry } from './store';
import type { Entry } from './types';
import { Heading, Headword, Shell } from '@/components/shell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/notice';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const stateOf = (entry: ExistingEntry): string =>
  entry.archived_at !== null ? 'Archived' : entry.status === 'ready' ? 'In Practice' : 'Waiting for Meaning';

/** Enough of a word to recognise it: what it is, what it means, where it is. */
function Existing({ match: { entry, sense, accepted } }: { match: Match<ExistingEntry> }) {
  const gloss = (sense ?? entry.senses[0])?.gloss;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <strong className="font-semibold break-words">
        <Headword>{entry.headword}</Headword>
      </strong>
      {gloss && <span className="text-small text-muted-foreground">{gloss}</span>}
      {/* Without this, a match on another form of the word looks like a mistake. */}
      {accepted && <span className="text-small text-muted-foreground">Also Accepted: {accepted}</span>}
      <Badge variant="outline" className="mt-1">
        {stateOf(entry)}
      </Badge>
    </div>
  );
}

interface Props {
  /** The cached corpus. */
  entries: Entry[];
  onClose: () => void;
  onCaptured: () => void;
}

export default function Capture({ entries, onClose, onCaptured }: Props) {
  const [headword, setHeadword] = useState('');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  // What this screen has learned that the cache may not know yet: words saved or
  // on their way, words the server said it already had, and words restored.
  const [recent, setRecent] = useState<ExistingEntry[]>([]);
  const [restoring, setRestoring] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const known = useMemo(() => {
    const byId = new Map<string, ExistingEntry>();
    for (const entry of [...entries, ...recent]) byId.set(entry.id, entry);
    return [...byId.values()];
  }, [entries, recent]);

  const { same, similar } = useMemo(() => findMatches(headword, known), [headword, known]);

  /** Record an entry, in place of any earlier record of it or of `replacing`. */
  const remember = (entry: ExistingEntry, replacing = entry.id) =>
    setRecent((list) => [...list.filter((e) => e.id !== replacing && e.id !== entry.id), entry]);

  async function save() {
    const word = headword.trim();
    if (!word || same.length) return;
    setFailed(false);
    setHeadword('');
    setNote('');
    input.current?.focus();
    // Counts as there from this moment, so typing it again before the server
    // answers cannot send a second copy.
    const sending = `sending:${crypto.randomUUID()}`;
    remember({ id: sending, headword: word, status: 'bare', archived_at: null, senses: [] });
    try {
      const { added, entry } = await captureEntry(word, note.trim() || undefined);
      remember(entry, sending);
      if (added) {
        setSaved((s) => [word, ...s]);
      } else {
        // Back in the field, where the match under it says it is already there.
        setHeadword(word);
        setNote(note);
      }
      onCaptured();
    } catch {
      // Capture is the one thing that must not be lost, so say so rather than
      // pretending. There is no offline queue for new words yet.
      setRecent((list) => list.filter((e) => e.id !== sending));
      setFailed(true);
      setHeadword(word);
      setNote(note);
    }
  }

  async function restore(entry: ExistingEntry) {
    setFailed(false);
    setRestoring(true);
    try {
      await archiveEntry(entry.id, false);
      remember({ ...entry, archived_at: null });
      onCaptured();
    } catch {
      setFailed(true);
    } finally {
      setRestoring(false);
    }
  }

  return (
    <Shell>
      <Button variant="ghost" size="sm" className="-ml-2 self-start text-muted-foreground" onClick={onClose}>
        <ArrowLeft />
        Back to Practice
      </Button>

      <Heading className="pb-1">New Word</Heading>

      <Card>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="headword">
              Word or Phrase
            </Label>
            <Input
              id="headword"
              ref={input}
              value={headword}
              onChange={(e) => setHeadword(e.target.value)}
              placeholder="hyperscaler"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
            />
            {/* Always present so a screen reader hears what appears in it. The
                negative margin takes back the gap while it is empty. */}
            <div aria-live="polite" className="grid gap-2 empty:-mt-2">
              {same.map((match) => (
                <Notice
                  key={match.entry.id}
                  icon={BookCheck}
                  actions={
                    match.entry.archived_at !== null && (
                      <Button size="sm" type="button" disabled={restoring} onClick={() => void restore(match.entry)}>
                        <RotateCcw />
                        Restore
                      </Button>
                    )
                  }
                >
                  <div className="flex flex-col gap-1">
                    <p className="text-small text-muted-foreground">Already There</p>
                    <Existing match={match} />
                  </div>
                </Notice>
              ))}
              {same.length === 0 && similar.length > 0 && (
                <>
                  <p className="text-small text-muted-foreground">Similar Words</p>
                  <ul className="list-none divide-y divide-border rounded-md bg-muted p-0">
                    {similar.map((match) => (
                      <li key={match.entry.id} className="px-4 py-3">
                        <Existing match={match} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="note">
              Note
              <span className="font-normal text-muted-foreground">Optional</span>
            </Label>
            <Input
              id="note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Source and Context"
            />
          </div>
          <Button size="xl" type="submit" className="mt-1 w-full pr-5" disabled={!headword.trim() || same.length > 0}>
            Save
            <Plus />
          </Button>
        </form>
      </Card>

      {failed && (
        <Notice tone="error" icon={TriangleAlert}>
          That didn't reach the server. Try again once you have a connection.
        </Notice>
      )}

      {saved.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-small text-muted-foreground">Saved</p>
          <Card className="gap-0 overflow-hidden p-0">
            <ul className="list-none divide-y divide-border p-0">
              {saved.map((word) => (
                <li key={word} className="flex items-center gap-3 px-4 py-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-success/12 text-success">
                    <Check className="size-4" strokeWidth={2.5} />
                  </span>
                  <span className="font-semibold break-words">{word}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      )}
    </Shell>
  );
}
