import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Mail } from 'lucide-react';
import { useCatalog } from '../context/CatalogContext';
import { sanitizeUrlForHref } from '../lib/validators';

interface LegalPageProps {
  mode: 'privacy' | 'terms';
}

export const LegalPage: React.FC<LegalPageProps> = ({ mode }) => {
  const { appSettings } = useCatalog();
  const title = mode === 'privacy' ? 'Privacy Policy' : 'Terms & Conditions';
  const content = mode === 'privacy' ? appSettings.privacyPolicy : appSettings.termsAndConditions;
  const contactUrl = sanitizeUrlForHref(appSettings.contactUrl);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <Link to="/" className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white">
        <ArrowLeft className="w-4 h-4" />
        Back to {appSettings.appName}
      </Link>

      <div className="bg-[#081022] border border-[#162344] rounded-2xl p-6 sm:p-8 space-y-5">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">{title}</h1>
          <p className="text-xs text-slate-400 mt-1">
            {appSettings.appName} · Version {appSettings.appVersion}
          </p>
        </div>

        <div className="whitespace-pre-line text-sm text-slate-300 leading-relaxed border-t border-[#14203d] pt-5">
          {content || 'SSM TV legal policy details will be published here soon.'}
        </div>

        {(appSettings.contactEmail || contactUrl) && (
          <div className="border-t border-[#14203d] pt-4 text-xs text-slate-400 flex flex-wrap items-center gap-4">
            {appSettings.contactEmail && (
              <span className="inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-cyan-400" />
                {appSettings.contactEmail}
              </span>
            )}
            {contactUrl && (
              <a
                href={contactUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-400 hover:text-cyan-300 underline"
              >
                Contact Website
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
