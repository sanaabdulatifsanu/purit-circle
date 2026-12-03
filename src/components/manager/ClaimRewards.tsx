import React, { useState, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import {
  Wallet,
  Banknote,
  PhoneCall,
  Copy,
  Check,
  X,
  ArrowRight,
} from 'lucide-react';

const WITHDRAWAL_SUPPORT_NUMBER = '9633231212';

export const ClaimRewards: React.FC = () => {
  const { currentManager } = useApp();

  const [showContactModal, setShowContactModal] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowContactModal(false);
      }
    };
    if (showContactModal) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showContactModal]);

  const handleCopyNumber = () => {
    navigator.clipboard.writeText(WITHDRAWAL_SUPPORT_NUMBER);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-0.5">
          <div className="text-xs font-bold uppercase tracking-wider text-[#78847D]">
            Withdrawal Option
          </div>
          <div className="text-xs font-semibold text-[#123C32] bg-white border border-[#E2E9E3] px-3 py-1.5 rounded-xl shadow-2xs flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-[#1B6B50]" />
            <span className="text-[#78847D]">Available Balance:</span>
            <span className="font-mono font-bold text-[#123C32]">
              ₹{currentManager.walletBalance.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {/* Single Withdrawal Card */}
        <div className="max-w-md">
          <button
            type="button"
            onClick={() => setShowContactModal(true)}
            className="w-full p-5 sm:p-6 rounded-2xl text-left transition-all relative overflow-hidden flex flex-col justify-between cursor-pointer bg-[#123C32] text-white border-2 border-[#D5AE62] shadow-elevated hover:bg-[#113829] active:scale-[0.99]"
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="w-11 h-11 rounded-xl bg-white/15 text-[#D5AE62] flex items-center justify-center">
                <Banknote className="w-6 h-6" />
              </div>
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#D5AE62] text-[#123C32]">
                Direct Withdrawal
              </span>
            </div>

            <div>
              <h3 className="text-lg font-bold text-white">Withdrawal</h3>
              <p className="text-xs mt-1 text-[#F7F5EF]/80">
                Withdraw your available reward balance directly with team support
              </p>
            </div>

            <div className="mt-5 pt-3.5 border-t border-white/15 flex items-center justify-between text-xs font-bold">
              <span className="text-[#D5AE62]">Proceed to Withdrawal</span>
              <ArrowRight className="w-4 h-4 text-[#D5AE62]" />
            </div>
          </button>
        </div>
      </div>

      {/* Withdrawal Support Number Modal */}
      {showContactModal && (
        <div
          onClick={() => setShowContactModal(false)}
          className="fixed inset-0 z-50 bg-[#202B27]/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-[#E2E9E3] rounded-3xl max-w-sm w-full p-6 shadow-elevated relative text-center"
          >
            <button
              type="button"
              onClick={() => setShowContactModal(false)}
              className="absolute top-4 right-4 p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF] transition-colors cursor-pointer"
              aria-label="Close withdrawal contact modal"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-14 h-14 rounded-2xl bg-[#D5AE62]/20 border border-[#D5AE62]/40 text-[#123C32] flex items-center justify-center mx-auto mb-4">
              <PhoneCall className="w-7 h-7 text-[#123C32]" />
            </div>

            <h3 className="text-base font-bold text-[#123C32] mb-1">
              Reward Withdrawal Support
            </h3>
            <p className="text-xs text-[#78847D] mb-4">
              To process your withdrawal, please contact:
            </p>

            <div className="p-4 bg-[#F7F5EF] border-2 border-[#123C32] rounded-2xl mb-5 space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#78847D] block">
                Withdrawal Helpline
              </span>
              <div className="text-2xl font-mono font-extrabold text-[#123C32] tracking-wider">
                {WITHDRAWAL_SUPPORT_NUMBER}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <a
                href={`tel:${WITHDRAWAL_SUPPORT_NUMBER}`}
                className="btn-primary py-2.5 rounded-xl font-bold flex items-center justify-center gap-1.5"
              >
                <PhoneCall className="w-3.5 h-3.5" /> Call Now
              </a>

              <button
                type="button"
                onClick={handleCopyNumber}
                className="btn-secondary py-2.5 rounded-xl font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copiedPhone ? <Check className="w-3.5 h-3.5 text-[#21865A]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedPhone ? 'Copied!' : 'Copy Number'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowContactModal(false)}
              className="mt-4 text-xs text-[#78847D] hover:text-[#123C32] underline cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
