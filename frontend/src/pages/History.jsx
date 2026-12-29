import { useState, useEffect } from 'react';
import API from '../api';

export default function History() {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState(null);

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        const res = await API.get('/query/history');
        setHistory(res.data || []);
      } catch {
        setHistory([]);
      } finally {
        setLoading(false);
      }
    };
    fetchHistory();
  }, []);

  const handleCopy = (id, sql) => {
    navigator.clipboard.writeText(sql);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <div className="mb-6">
        <h1 className="text-lg font-semibold tracking-tight text-slate-100">
          Query History
        </h1>
        <p className="text-xs text-slate-400">
          Previously generated PostgreSQL queries saved to your account.
        </p>
      </div>

      {loading ? (
        <div className="rounded-xl border border-slate-800 bg-[#111827] py-16 text-center text-sm text-slate-500">
          Loading history...
        </div>
      ) : history.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#111827] py-16 text-center">
          <p className="text-sm font-medium text-slate-300">No history yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Queries you generate in the Workspace will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {history.map((item) => (
            <div
              key={item.id}
              className="overflow-hidden rounded-xl border border-slate-800 bg-[#111827]"
            >
              <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-4 py-3">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Prompt
                  </p>
                  <p className="mt-0.5 text-sm text-slate-200">{item.user_text}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(item.id, item.generated_sql)}
                  className="shrink-0 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-slate-600 hover:text-white"
                >
                  {copiedId === item.id ? 'Copied' : 'Copy SQL'}
                </button>
              </div>
              <div className="overflow-x-auto bg-[#0B0F17] px-4 py-3">
                <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-emerald-300">
                  <code>{item.generated_sql}</code>
                </pre>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
