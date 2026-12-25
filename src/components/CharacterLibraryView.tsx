import React from 'react';
import { Project } from '../types';
import { Bookmark, Users } from 'lucide-react';

interface CharacterLibraryViewProps {
  projects: Project[];
}

export const CharacterLibraryView: React.FC<CharacterLibraryViewProps> = ({ projects }) => {
  const allCharacters = projects.flatMap(p => p.characters || []);

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl space-y-1">
        <h1 className="text-2xl font-extrabold text-white">Central Character Library ({allCharacters.length})</h1>
        <p className="text-xs text-neutral-400">Vault of all recurring AI cast members across your projects.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-6">
        {allCharacters.length === 0 ? (
          <div className="md:col-span-4 text-center py-20 bg-neutral-900 border border-neutral-800 rounded-3xl text-neutral-500 text-xs">
            No characters saved in library yet.
          </div>
        ) : (
          allCharacters.map(char => (
            <div key={char.id} className="bg-neutral-900 border border-neutral-800 rounded-3xl overflow-hidden shadow-xl group">
              <div className="h-56 relative overflow-hidden">
                <img src={char.portraitUrl} alt={char.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
                <span className="absolute top-3 left-3 px-2 py-1 rounded bg-neutral-950/80 text-amber-400 text-[10px] font-bold">
                  {char.role}
                </span>
              </div>
              <div className="p-5 space-y-2">
                <h3 className="font-bold text-white text-base">{char.name}</h3>
                <p className="text-xs text-neutral-400">Age {char.age} • {char.ethnicity}</p>
                <p className="text-[11px] text-neutral-300 line-clamp-2 pt-1">{char.personality}</p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
