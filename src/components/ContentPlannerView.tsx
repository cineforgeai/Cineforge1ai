import React, { useState } from 'react';
import { Project, ContentPlanItem } from '../types';
import { CalendarDays, Plus, Sparkles } from 'lucide-react';

interface ContentPlannerViewProps {
  currentProject: Project;
}

export const ContentPlannerView: React.FC<ContentPlannerViewProps> = ({ currentProject }) => {
  const [plans, setPlans] = useState<ContentPlanItem[]>([
    {
      id: 'plan-1',
      title: `${currentProject.title} - Official Trailer Teaser`,
      platform: 'YouTube',
      scheduledDate: '2027-01-15',
      status: 'Ready',
      format: 'Trailer'
    },
    {
      id: 'plan-2',
      title: `${currentProject.title} - Behind the Scenes Character Spot`,
      platform: 'TikTok',
      scheduledDate: '2027-01-18',
      status: 'In Production',
      format: 'Short'
    },
    {
      id: 'plan-3',
      title: `${currentProject.title} - Full Cinematic Premiere`,
      platform: 'Cinema Release',
      scheduledDate: '2027-02-01',
      status: 'Planned',
      format: 'Full Feature'
    }
  ]);

  const [isAdding, setIsAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const handleAdd = () => {
    const title = newTitle.trim() || `${currentProject.title} — New Teaser Drop`;
    setPlans((prev) => [
      {
        id: `plan-${Date.now()}`,
        title,
        platform: 'YouTube',
        scheduledDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        status: 'Planned',
        format: 'Short',
      },
      ...prev,
    ]);
    setNewTitle('');
    setIsAdding(false);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-white">Social Media & Release Content Planner</h1>
          <p className="text-xs text-neutral-400">Schedule promotional clips, YouTube trailers, TikTok shorts, and cinematic premieres.</p>
        </div>
        <button
          onClick={() => setIsAdding((p) => !p)}
          className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs flex items-center gap-2"
        >
          <Plus size={16} /> Schedule Content
        </button>
      </div>

      {isAdding && (
        <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-4 flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Release item title..."
            className="flex-1 min-w-[200px] bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2 text-xs text-white"
          />
          <button
            onClick={handleAdd}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs"
          >
            Add to Schedule
          </button>
        </div>
      )}

      <div className="space-y-3">
        {plans.map(plan => (
          <div key={plan.id} className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 flex items-center justify-between shadow-xl">
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 font-bold text-xs">
                {plan.platform[0]}
              </div>
              <div>
                <h3 className="font-bold text-white text-sm">{plan.title}</h3>
                <p className="text-xs text-neutral-400">{plan.platform} • {plan.format} • Scheduled for {plan.scheduledDate}</p>
              </div>
            </div>
            <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
              plan.status === 'Ready' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
              plan.status === 'In Production' ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
              'bg-neutral-800 text-neutral-400 border border-neutral-700'
            }`}>
              {plan.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
