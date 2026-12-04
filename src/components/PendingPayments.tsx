import React, { useState } from 'react';
import { Bill, Cafe } from '../types';
import { updateLocalBill } from '../services/storage';
import { syncBillToSheets } from '../services/googleSheetsSync';
import { showToast } from '../services/toast';

interface PendingPaymentsProps {
  cafe: Cafe;
  bills: Bill[];
  onSelectBillToPrint: (bill: Bill) => void;
}

export const PendingPayments: React.FC<PendingPaymentsProps> = ({ cafe, bills, onSelectBillToPrint }) => {
  const pendingBills = bills.filter((bill) => bill.status === 'pending');
  const [paymentBill, setPaymentBill] = useState<Bill | null>(null);
  const [paymentMode, setPaymentMode] = useState<'cash' | 'upi' | 'split'>('cash');
  const [splitCash, setSplitCash] = useState('');
  const [splitUpi, setSplitUpi] = useState('');

  const settlePayment = () => {
    if (!paymentBill) return;
    let splitDetails: Bill['splitDetails'];
    if (paymentMode === 'split') {
      const cash = Number(splitCash) || 0;
      const upi = Number(splitUpi) || 0;
      if (cash < 0 || upi < 0 || Math.abs(cash + upi - paymentBill.grandTotal) > 0.01) {
        showToast(`Split amounts must total ₹${paymentBill.grandTotal.toFixed(2)}.`, 'warning');
        return;
      }
      splitDetails = { cash, upi };
    }
    const updated = updateLocalBill(cafe.id, paymentBill.id, {
      paymentMode,
      splitDetails,
      status: 'paid',
      paidAt: new Date().toISOString(),
      includeQr: paymentMode === 'upi' || (paymentMode === 'split' && (splitDetails?.upi || 0) > 0),
    });
    if (!updated) return;
    syncBillToSheets(cafe, updated).catch(() => {});
    if (window.confirm(`Payment recorded for ${updated.billNumber}. Print the payment slip now?`)) {
      onSelectBillToPrint(updated);
    }
    showToast(`${updated.billNumber} marked paid by ${paymentMode.toUpperCase()}.`, 'success');
    setPaymentBill(null);
  };

  return (
    <div className="max-w-7xl mx-auto px-2 sm:px-4 py-3 sm:py-4 space-y-4">
      <section className="bg-[#fffbf5] rounded-3xl border border-amber-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-amber-100 flex items-center justify-between">
          <div><h2 className="font-extrabold text-base text-[#2b2320]">Pending Payments</h2><p className="text-xs text-[#7d6e67]">Bills already generated and waiting for collection.</p></div>
          <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-1 text-[10px] font-bold">{pendingBills.length} due</span>
        </div>
        {pendingBills.length === 0 ? <p className="p-4 text-xs text-[#8c7a72]">No pending payments.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-left min-w-[620px]">
            <thead className="bg-[#faf6f0] text-[10px] uppercase text-[#8c7a72]"><tr><th className="px-4 py-2">Bill / Date</th><th className="px-4 py-2">Table</th><th className="px-4 py-2">Items</th><th className="px-4 py-2">Total</th><th className="px-4 py-2 text-right">Payment</th></tr></thead>
            <tbody>{pendingBills.map((bill) => <tr key={bill.id} className="border-t border-[#eedecb] text-xs">
              <td className="px-4 py-2.5"><strong>{bill.billNumber}</strong><span className="block text-[10px] text-[#8c7a72]">{new Date(bill.createdAt).toLocaleString('en-IN')}</span></td>
              <td className="px-4 py-2.5 font-semibold">{bill.tableOrToken}</td>
              <td className="px-4 py-2.5 max-w-[260px] truncate" title={bill.items.map((item) => `${item.quantity}x ${item.name}`).join(', ')}>{bill.items.map((item) => `${item.quantity}x ${item.name}`).join(', ')}</td>
              <td className="px-4 py-2.5 font-extrabold">₹{bill.grandTotal.toFixed(2)}</td>
              <td className="px-4 py-2.5 text-right"><button onClick={() => { setPaymentBill(bill); setPaymentMode('cash'); setSplitCash(''); setSplitUpi(''); }} className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold">Pay</button></td>
            </tr>)}</tbody>
          </table></div>
        )}
      </section>

      {paymentBill && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"><div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl border border-[#eedecb]">
        <div className="flex items-start justify-between"><div><h3 className="font-extrabold text-base text-[#2b2320]">Collect Payment</h3><p className="text-xs text-[#7d6e67] mt-1">{paymentBill.billNumber} · {paymentBill.tableOrToken} · ₹{paymentBill.grandTotal.toFixed(2)}</p></div><button onClick={() => setPaymentBill(null)} className="text-[#7d6e67]">×</button></div>
        <label className="block text-[11px] font-bold text-[#7d6e67] mt-4 mb-1">Payment method</label>
        <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as 'cash' | 'upi' | 'split')} className="w-full rounded-xl border border-[#eedecb] bg-[#fffbf5] p-2.5 text-sm font-semibold"><option value="cash">Cash</option><option value="upi">UPI</option><option value="split">Split (Cash + UPI)</option></select>
        {paymentMode === 'split' && <div className="grid grid-cols-2 gap-2 mt-3"><label className="text-[10px] font-bold text-[#7d6e67]">Cash<input type="number" min="0" step="0.01" value={splitCash} onChange={(e) => setSplitCash(e.target.value)} className="mt-1 w-full rounded-lg border border-[#eedecb] p-2 text-sm" /></label><label className="text-[10px] font-bold text-[#7d6e67]">UPI<input type="number" min="0" step="0.01" value={splitUpi} onChange={(e) => setSplitUpi(e.target.value)} className="mt-1 w-full rounded-lg border border-[#eedecb] p-2 text-sm" /></label><p className="col-span-2 text-[10px] text-[#8c7a72]">Combined amount must equal ₹{paymentBill.grandTotal.toFixed(2)}.</p></div>}
        <button onClick={settlePayment} className="mt-4 w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 text-sm font-bold">Confirm Payment</button>
      </div></div>}
    </div>
  );
};
