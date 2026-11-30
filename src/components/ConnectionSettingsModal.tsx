import { useState } from 'react';
import { Modal } from './ui';
import {
  DEFAULT_AI_SETTINGS,
  PROVIDER_PROFILES,
  loadAiSettings,
  normalizeAiSettings,
  profileFor,
  saveAiSettings,
  sessionApiKey,
  testConnection,
  validateAiSettings,
  type AiConnectionSettings,
  type ConnectionTestResult,
} from '../adapters/aiAdapter';

/**
 * BYOK connection panel.
 *
 * The key field is the only secret: it starts empty, is masked, can be revealed for
 * one look and cleared with one button. It lives in this tab's memory only — the
 * saved record never contains it, and the panel says so where the field is.
 */
export function ConnectionSettingsModal({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<AiConnectionSettings>(() => loadAiSettings());
  const [key, setKey] = useState(sessionApiKey.get() ?? '');
  const [reveal, setReveal] = useState(false);
  const [test, setTest] = useState<ConnectionTestResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const validation = validateAiSettings(settings);
  const profile = profileFor(settings.provider);

  const patch = <K extends keyof AiConnectionSettings>(field: K, value: AiConnectionSettings[K]) => {
    setSettings((current) => normalizeAiSettings({ ...current, [field]: value }));
    setSaveMessage(null);
    setTest(null);
  };

  const chooseProvider = (provider: string) => {
    const next = normalizeAiSettings({
      ...settings,
      provider: provider as AiConnectionSettings['provider'],
      baseUrl: profileFor(provider as AiConnectionSettings['provider'])?.baseUrl ?? '',
      model: profileFor(provider as AiConnectionSettings['provider'])?.model ?? '',
    });
    setSettings(next);
    setSaveMessage(null);
    setTest(null);
  };

  const runTest = async () => {
    setTesting(true);
    setTest(null);
    try {
      const result = await testConnection(settings, key.trim() ? key : null);
      setTest(result);
    } finally {
      setTesting(false);
    }
  };

  const save = () => {
    if (!validation.ok) {
      setSaveMessage({ ok: false, text: '入力を確認してください。' });
      return;
    }
    sessionApiKey.set(key.trim() ? key : null);
    const written = saveAiSettings(settings);
    setSaveMessage(
      written.ok
        ? { ok: true, text: '保存しました。API キーはこのタブのメモリにのみ保持しています。' }
        : { ok: false, text: written.error ?? '保存できませんでした。' },
    );
    if (written.ok && settings.provider === 'local') {
      setSaveMessage({ ok: true, text: 'ローカルルールエンジンで動作します（通信なし）。' });
    }
  };

  return (
    <Modal title="AI 接続設定" titleJp="接続" onClose={onClose} className="connection-modal" testId="connection-modal">
      <p className="connection-lead">
        白花館の計算は AI なしで完結します。AI を使う場合だけ、ここにキーを入れてください。送信は「提案」ボタンを押したときだけで、
        モデルの JSON をそのまま送ります（キーは保存しません）。
      </p>

      <div className="connection-grid">
        <label className="connection-field">
          <span>エンジン</span>
          <select value={settings.provider} onChange={(event) => chooseProvider(event.target.value)} data-testid="connection-provider">
            <option value="local">ローカルルールのみ（推奨・通信なし）</option>
            {PROVIDER_PROFILES.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
          <small>
            {settings.provider === 'local'
              ? '決定的なルールで改善提案を生成します。オフラインでも同じ結果になります。'
              : profile?.note}
          </small>
        </label>

        {settings.provider !== 'local' ? (
          <>
            <label className="connection-field">
              <span>Base URL</span>
              <input
                type="url"
                value={settings.baseUrl}
                spellCheck={false}
                placeholder="https://api.example.com/v1"
                aria-invalid={Boolean(validation.fields.baseUrl)}
                aria-label="Base URL"
                onChange={(event) => patch('baseUrl', event.target.value)}
              />
              <small>https のみ（localhost は http 可）。エンドポイントは自動で組み立てます。</small>
              {validation.fields.baseUrl ? <em className="field-error">{validation.fields.baseUrl}</em> : null}
            </label>

            <label className="connection-field">
              <span>モデル ID</span>
              <input
                type="text"
                value={settings.model}
                spellCheck={false}
                placeholder="gpt-4o-mini"
                aria-invalid={Boolean(validation.fields.model)}
                aria-label="モデル ID"
                onChange={(event) => patch('model', event.target.value)}
              />
              <small>{profile ? `${profile.label} のモデル名をそのまま入力します。` : 'モデル名を入力します。'}</small>
              {validation.fields.model ? <em className="field-error">{validation.fields.model}</em> : null}
            </label>

            <label className="connection-field">
              <span>Temperature</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.1}
                value={settings.temperature}
                aria-label="Temperature"
                onChange={(event) => patch('temperature', Number(event.target.value))}
              />
              <small>0 に近いほど提案が安定します。</small>
            </label>

            <label className="connection-field">
              <span>
                出力上限 <small className="connection-unit">tokens</small>
              </span>
              <input
                type="number"
                min={64}
                max={8000}
                step={64}
                value={settings.maxOutputTokens}
                aria-label="出力上限"
                onChange={(event) => patch('maxOutputTokens', Number(event.target.value))}
              />
              <small>提案 JSON を収めるため 800 以上を推奨します。</small>
            </label>

            <div className="connection-field connection-key">
              <span>API キー</span>
              <div className="connection-key-row">
                <input
                  type={reveal ? 'text' : 'password'}
                  value={key}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="sk-…"
                  aria-label="API キー"
                  onChange={(event) => {
                    setKey(event.target.value);
                    setSaveMessage(null);
                    setTest(null);
                  }}
                />
                <button type="button" className="btn btn-sm" onClick={() => setReveal((value) => !value)}>
                  {reveal ? '隠す' : '表示'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    sessionApiKey.clear();
                    setKey('');
                    setReveal(false);
                    setSaveMessage({ ok: true, text: 'API キーをこのタブのメモリから消去しました。' });
                  }}
                >
                  クリア
                </button>
              </div>
              <small>このタブのメモリにのみ保持します。保存・書き出し・ログ出力は行いません。再読み込みで消えます。</small>
            </div>

            <label className="connection-field connection-toggle">
              <span>AI 提案を使う</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.enabled}
                className={`switch ${settings.enabled ? 'on' : ''}`}
                onClick={() => patch('enabled', !settings.enabled)}
              >
                <span className="switch-knob" />
                <span>{settings.enabled ? 'ON' : 'OFF'}</span>
              </button>
              <small>OFF のあいだは、ボタンを押しても一切通信しません。</small>
            </label>

            {profile?.docs ? (
              <p className="connection-docs">
                キーの取得: <a href={profile.docs} target="_blank" rel="noreferrer">{profile.docs}</a>
              </p>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="connection-test-row">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void runTest()}
          disabled={testing || (settings.provider !== 'local' && !key.trim())}
          data-testid="connection-test"
        >
          {testing ? '確認中…' : '接続テスト'}
        </button>
        <span className="connection-test-note">
          {settings.provider === 'local'
            ? 'ローカルエンジンは通信しません。押すと常に成功します。'
            : '最小のメッセージだけを送ります。モデルのデータは含みません。'}
        </span>
      </div>

      {test ? (
        <p className={`connection-status ${test.ok ? 'ok' : 'err'}`} role="status" data-testid="connection-status">
          {test.ok ? '接続 OK' : '接続できません'}
          {test.status ? `（HTTP ${test.status}）` : ''} · {test.latencyMs} ms · {test.message}
        </p>
      ) : null}

      {!validation.ok ? (
        <p className="connection-status err" role="alert">
          {validation.messages.join(' ')}
        </p>
      ) : null}

      <div className="connection-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          閉じる
        </button>
        <button type="button" className="btn btn-primary" onClick={save} data-testid="connection-save">
          保存
        </button>
      </div>

      {saveMessage ? (
        <p className={`connection-status ${saveMessage.ok ? 'ok' : 'err'}`} role="status">
          {saveMessage.text}
        </p>
      ) : null}

      <p className="connection-footnote">
        初期値: {DEFAULT_AI_SETTINGS.provider === 'local' ? 'ローカルルール' : DEFAULT_AI_SETTINGS.provider} · 現在:{' '}
        {settings.provider === 'local' ? 'ローカルルール' : `${profile?.label ?? settings.provider} / ${settings.model || '未設定'}`} ·{' '}
        出力上限 {settings.maxOutputTokens} tokens
      </p>
    </Modal>
  );
}
