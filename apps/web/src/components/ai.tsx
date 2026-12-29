'use client';

import {
  AI_FAILED,
  AI_OFF,
  AI_USED_UP,
  type AiLanguage,
  aiLanguageSchema,
  type AiStatus,
  aiStatusSchema,
  type RewriteTexts,
  type RewrittenTexts,
  rewrittenTextsSchema,
} from '@dsignos/contracts';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { callApi } from '../lib/api';
import { describeError, type ErrorTexts } from '../lib/errors';
import { AI_LANGUAGE_LABELS } from '../lib/labels';

export const AI_ERRORS: ErrorTexts = {
  429: 'Even rustig aan. Probeer het over een minuut opnieuw.',
  [AI_USED_UP]: 'De AI-aanvragen van deze maand zijn op.',
  [AI_FAILED]: 'De AI gaf geen bruikbaar antwoord. Probeer het opnieuw, of schrijf het anders.',
  [AI_OFF]: 'De AI-hulp staat uit op deze server.',
};

interface Ai {
  status: AiStatus;
  /** Asks something and counts again what is left of this month. */
  ask: <Answer>(
    path: string,
    body: object,
    schema: { parse: (value: unknown) => Answer },
  ) => Promise<Answer>;
}

const AiContext = createContext<Ai | null>(null);

/** Null when there is no AI on this server, or not for this user. Then nothing of it is shown. */
export const useAi = () => useContext(AiContext);

export function AiAccess({
  tenantId,
  allowed,
  children,
}: {
  tenantId: string;
  allowed: boolean;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<AiStatus>();
  const load = useCallback(
    async () => aiStatusSchema.parse(await callApi('/ai', 'GET', undefined, tenantId)),
    [tenantId],
  );
  useEffect(() => {
    if (!allowed) return;
    let current = true;
    load().then(
      (loaded) => {
        if (current) setStatus(loaded);
      },
      // The dashboard works without it.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [load, allowed]);

  const ai = useMemo<Ai | null>(
    () =>
      status?.available
        ? {
            status,
            ask: async (path, body, schema) => {
              try {
                return schema.parse(await callApi(path, 'POST', body, tenantId));
              } finally {
                load().then(setStatus, () => undefined);
              }
            },
          }
        : null,
    [status, load, tenantId],
  );
  return <AiContext value={ai}>{children}</AiContext>;
}

/** What is left, and who reads along. */
export function AiNote({ status }: { status: AiStatus }) {
  const left = Math.max(0, status.monthlyLimit - status.usedThisMonth);
  return (
    <small>
      Nog {left} van {status.monthlyLimit} AI-aanvragen deze maand. Wat je invult, gaat naar
      Anthropic, het bedrijf achter deze AI. Schrijf er geen persoonsgegevens in.
    </small>
  );
}

function useRewrite() {
  const ai = useAi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const rewrite = async (body: RewriteTexts): Promise<RewrittenTexts | undefined> => {
    setBusy(true);
    setError(undefined);
    try {
      return await ai?.ask('/ai/texts', body, rewrittenTextsSchema);
    } catch (cause) {
      setError(describeError(cause, AI_ERRORS));
    } finally {
      setBusy(false);
    }
  };
  return { ai, busy, error, rewrite };
}

function LanguageSelect({
  value,
  onChange,
}: {
  value: AiLanguage;
  onChange: (language: AiLanguage) => void;
}) {
  return (
    <select
      aria-label="Taal van de vertaling"
      value={value}
      onChange={({ target }) => onChange(aiLanguageSchema.parse(target.value))}
    >
      {aiLanguageSchema.options.map((language) => (
        <option key={language} value={language}>
          {AI_LANGUAGE_LABELS[language]}
        </option>
      ))}
    </select>
  );
}

interface TextHelpProps {
  text: string;
  /** What fits in the field. */
  maxLength: number;
  onUse: (text: string) => void;
}

/** Proposes another text for one field. The user decides what happens with it. */
export function TextHelp({ text, maxLength, onUse }: TextHelpProps) {
  const { ai, busy, error, rewrite } = useRewrite();
  const [language, setLanguage] = useState<AiLanguage>('fr');
  const [proposal, setProposal] = useState<RewrittenTexts['texts'][number]>();
  if (!ai) return null;
  const run = async (task: RewriteTexts['task']) => {
    setProposal(undefined);
    setProposal((await rewrite({ texts: [text], task, maxLength }))?.texts[0]);
  };
  const disabled = busy || text.trim() === '';
  const button = (label: string, task: RewriteTexts['task']) => (
    <button type="button" className="secondary" disabled={disabled} onClick={() => void run(task)}>
      {label}
    </button>
  );
  return (
    <details className="ai">
      <summary>Hulp van AI bij deze tekst</summary>
      <div className="actions">
        {button('Verbeteren', { type: 'improve' })}
        {button('Inkorten', { type: 'shorten' })}
      </div>
      <div className="actions">
        <LanguageSelect value={language} onChange={setLanguage} />
        {button('Vertalen', { type: 'translate', language })}
      </div>
      {busy && <p role="status">De AI is bezig…</p>}
      {error && <p role="alert">{error}</p>}
      {proposal && (
        <div role="group" aria-label="Voorstel van de AI">
          <blockquote>{proposal.text}</blockquote>
          {proposal.numbersDiffer && (
            <p role="alert">Let op: er staan andere cijfers in dan in jouw tekst. Kijk ze na.</p>
          )}
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                onUse(proposal.text);
                setProposal(undefined);
              }}
            >
              Overnemen
            </button>
            <button type="button" className="secondary" onClick={() => setProposal(undefined)}>
              Niet overnemen
            </button>
          </div>
        </div>
      )}
      <AiNote status={ai.status} />
    </details>
  );
}

interface TranslateAllProps {
  texts: string[];
  maxLength: number;
  /** Gets for every text what it became. */
  onUse: (translated: Map<string, string>) => void;
}

/** Translates all texts of one design at once, for example of a copy for guests who speak French. */
export function TranslateAll({ texts, maxLength, onUse }: TranslateAllProps) {
  const { ai, busy, error, rewrite } = useRewrite();
  const [language, setLanguage] = useState<AiLanguage>('fr');
  const [done, setDone] = useState<string[]>();
  const different = [...new Set(texts.filter((text) => text.trim() !== ''))];
  if (!ai || different.length === 0) return null;
  const run = async () => {
    setDone(undefined);
    const answer = await rewrite({
      ...{ texts: different, task: { type: 'translate', language }, maxLength },
    });
    if (!answer) return;
    onUse(new Map(different.map((text, index) => [text, answer.texts[index]?.text ?? text])));
    setDone(answer.texts.filter((it) => it.numbersDiffer).map((it) => it.text));
  };
  return (
    <details className="ai">
      <summary>Alle teksten vertalen met AI</summary>
      <p>
        Dit vervangt de teksten hierboven. Wil je de eerste taal ook houden, maak dan eerst een
        kopie van deze schermindeling.
      </p>
      <div className="actions">
        <LanguageSelect value={language} onChange={setLanguage} />
        <button type="button" className="secondary" disabled={busy} onClick={() => void run()}>
          {different.length === 1 ? 'De tekst vertalen' : `${different.length} teksten vertalen`}
        </button>
      </div>
      {busy && <p role="status">De AI is bezig…</p>}
      {error && <p role="alert">{error}</p>}
      {done && (
        <p role="status">
          De teksten zijn vertaald, maar nog niet bewaard. Kijk na of ze kloppen en nog in hun vak
          passen.
        </p>
      )}
      {done && done.length > 0 && (
        <p role="alert">Let op: hier staan andere cijfers in dan eerst: {done.join(' / ')}</p>
      )}
      <AiNote status={ai.status} />
    </details>
  );
}
