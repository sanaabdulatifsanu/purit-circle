import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PlusCircle, X, CheckCircle2, AlertCircle } from 'lucide-react';

export const AddRestaurantModal: React.FC = () => {
  const { 
    isAddRestaurantModalOpen, 
    setIsAddRestaurantModalOpen, 
    addRestaurantReferral 
  } = useApp();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Form State
  const [formData, setFormData] = useState({
    restaurantName: '',
    mobile: '',
    gstNumber: '',
  });

  if (!isAddRestaurantModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormFeedback(null);
    setIsSubmitting(true);

    try {
      const result = await addRestaurantReferral(formData);
      if (result.success) {
        setFormFeedback({ type: 'success', message: result.message });
        setTimeout(() => {
          setIsAddRestaurantModalOpen(false);
          setFormFeedback(null);
          setFormData({
            restaurantName: '',
            mobile: '',
            gstNumber: '',
          });
        }, 1200);
      } else {
        setFormFeedback({ type: 'error', message: result.message });
      }
    } catch (err: any) {
      setFormFeedback({ type: 'error', message: err.message || 'Failed to submit restaurant referral.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setIsAddRestaurantModalOpen(false);
    setFormFeedback(null);
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#202B27]/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
      <div className="bg-[#FFFFFF] border border-[#E2E9E3] rounded-2xl max-w-md w-full max-h-[92vh] sm:max-h-[88vh] flex flex-col shadow-elevated relative overflow-hidden">
        
        {/* Sticky / Fixed Header */}
        <div className="px-4 py-3.5 sm:px-6 sm:py-4 border-b border-[#E2E9E3] flex items-center justify-between bg-white shrink-0">
          <div className="pr-3">
            <h2 className="text-base sm:text-lg font-bold text-[#123C32] flex items-center gap-2">
              <PlusCircle className="w-5 h-5 text-[#1B6B50] shrink-0" /> Submit Restaurant Referral
            </h2>
            <p className="text-[11px] sm:text-xs text-[#78847D] mt-0.5 line-clamp-1">
              Submit outlet details for Admin verification &amp; automated Purity ID mapping.
            </p>
          </div>
          <button 
            type="button"
            onClick={handleClose}
            className="p-1.5 text-[#78847D] hover:text-[#123C32] rounded-lg hover:bg-[#F7F5EF] transition-colors shrink-0 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form wrapping scrollable body and fixed footer */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden min-h-0">
          
          {/* Scrollable Form Body */}
          <div className="p-4 sm:p-6 overflow-y-auto overscroll-contain flex-1 space-y-4 text-xs">
            {formFeedback && (
              <div className={`p-3 rounded-xl text-xs flex items-center gap-2 ${formFeedback.type === 'success' ? 'bg-[#21865A]/10 text-[#21865A] border border-[#21865A]/30' : 'bg-[#D9534F]/10 text-[#D9534F] border border-[#D9534F]/30'}`}>
                {formFeedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                <span>{formFeedback.message}</span>
              </div>
            )}

            <div>
              <label className="font-semibold text-[#202B27] block mb-1">Restaurant Name *</label>
              <input 
                type="text" 
                required 
                placeholder="e.g. Saffron Bistro"
                value={formData.restaurantName}
                onChange={e => setFormData({ ...formData, restaurantName: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
              />
            </div>

            <div>
              <label className="font-semibold text-[#202B27] block mb-1">Mobile Number *</label>
              <input 
                type="tel" 
                required 
                maxLength={10}
                placeholder="10-digit restaurant mobile number"
                value={formData.mobile}
                onChange={e => setFormData({ ...formData, mobile: e.target.value })}
                className="w-full px-3 py-2.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none"
              />
            </div>

            <div>
              <label className="font-semibold text-[#202B27] block mb-1">GST Number (Optional)</label>
              <input 
                type="text" 
                placeholder="22AAAAA0000A1Z5"
                value={formData.gstNumber}
                onChange={e => setFormData({ ...formData, gstNumber: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2.5 rounded-lg border border-[#E2E9E3] focus:border-[#123C32] focus:outline-none uppercase font-mono"
              />
            </div>
          </div>

          {/* Fixed / Sticky Footer */}
          <div className="px-4 py-3 sm:px-6 sm:py-3.5 bg-[#F7F5EF] border-t border-[#E2E9E3] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3 shrink-0">
            <button 
              type="button" 
              onClick={handleClose}
              className="btn-secondary text-xs w-full sm:w-auto py-2.5 px-4 justify-center cursor-pointer"
            >
              Cancel
            </button>
            <button 
              type="submit" 
              disabled={isSubmitting}
              className="btn-primary text-xs w-full sm:w-auto py-2.5 px-5 justify-center shadow-xs cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'Saving to Database...' : 'Submit for Admin Verification'}
            </button>
          </div>

        </form>
      </div>
    </div>
  );
};
