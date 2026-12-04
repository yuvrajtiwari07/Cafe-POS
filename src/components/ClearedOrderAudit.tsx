import React, { useEffect, useState } from 'react';
import { Cafe, ClearedOrderAudit as ClearedOrderAuditRecord } from '../types';
import { getClearedOrderAudits, saveAllClearedOrderAudits } from '../services/storage';
import { cleanData, collection, db, doc, onSnapshot, setDoc } from '../database';

interface ClearedOrderAuditProps { cafe: Cafe; user?: any }

export const ClearedOrderAudit: React.FC<ClearedOrderAuditProps> = ({ cafe, user }) => {
  const [audits, setAudits] = useState<ClearedOrderAuditRecord[]>(() => getClearedOrderAudits(cafe.id));
  const [selected, setSelected] = useState<ClearedOrderAuditRecord | null>(null);

  useEffect(() => {
    setAudits(getClearedOrderAudits(cafe.id));
    if (!cafe.id || cafe.id === 'default-corner-cafe' || !user) return;
    const unsub = onSnapshot(collection(db, 'cafes', cafe.id, 'clearedOrderAudits'), (snapshot) => {
      const remote = snapshot.docs.map((d) => ({ ...d.data(), id: d.id, cafeId: cafe.id } as ClearedOrderAuditRecord));
      const remoteIds = new Set(remote.map((audit) => audit.id));
      const localOnly = getClearedOrderAudits(cafe.id).filter((audit) => !remoteIds.has(audit.id));
      const merged = [...remote, ...localOnly].sort((a, b) => b.clearedAt.localeCompare(a.clearedAt));
      setAudits(merged);
      saveAllClearedOrderAudits(cafe.id, merged);
      localOnly.forEach((audit) => setDoc(doc(db, 'cafes', cafe.id, 'clearedOrderAudits', audit.id), cleanData(audit)).catch(() => {}));
    }, (err) => console.warn('Cleared order audit sync info:', err.message));
    return () => unsub();
  }, [cafe.id, user]);

  return <div className="max-w-7xl mx-auto px-2 sm:px-4 py-3 sm:py-4 space-y-4">
    <section className="bg-[#fffbf5] rounded-3xl border border-[#eedecb] shadow-xs overflow-hidden">
      <div className="px-4 py-3 border-b border-[#eedecb]"><h2 className="font-extrabold text-base text-[#2b2320]">Cleared Order Audit</h2><p className="text-xs text-[#7d6e67]">Unbilled items saved when a table was cleared.</p></div>
      {audits.length === 0 ? <p className="p-4 text-xs text-[#8c7a72]">No cleared unbilled orders.</p> : <div className="divide-y divide-[#eedecb]">{audits.map((audit) => <button key={audit.id} onClick={() => setSelected(audit)} className="w-full p-3 px-4 text-left hover:bg-[#faf6f0] flex items-center justify-between gap-3"><span><strong className="text-xs text-[#2b2320]">{audit.tableNumber}</strong><span className="block text-[10px] text-[#7d6e67]">Cleared {new Date(audit.clearedAt).toLocaleString('en-IN')} · {audit.clearedBy}</span></span><span className="text-[11px] font-bold text-[#ea580c]">{audit.order.items.length} items · ₹{audit.order.grandTotal.toFixed(2)} · View</span></button>)}</div>}
    </section>
    {selected && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4" onClick={() => setSelected(null)}><div className="w-full max-w-lg rounded-3xl bg-white p-5 shadow-2xl border border-[#eedecb] max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start justify-between"><div><h3 className="font-extrabold text-base text-[#2b2320]">Cleared Order · {selected.tableNumber}</h3><p className="text-[11px] text-[#7d6e67]">Cleared {new Date(selected.clearedAt).toLocaleString('en-IN')} by {selected.clearedBy}</p></div><button onClick={() => setSelected(null)} className="text-[#7d6e67]">×</button></div>
      <div className="mt-4 divide-y divide-[#eedecb]">{selected.order.items.map((item, index) => <div key={`${item.menuItemId}-${index}`} className="py-2 flex justify-between text-xs"><span>{item.quantity} × {item.name}{item.notes ? <em className="block text-[10px] text-[#8c7a72]">{item.notes}</em> : null}</span><strong>₹{(item.price * item.quantity).toFixed(2)}</strong></div>)}</div>
      <div className="mt-3 border-t border-[#eedecb] pt-3 text-xs space-y-1"><div className="flex justify-between"><span>Order type</span><strong className="capitalize">{selected.order.orderType}</strong></div>{selected.order.customerMobile && <div className="flex justify-between"><span>Customer mobile</span><strong>{selected.order.customerMobile}</strong></div>}<div className="flex justify-between font-extrabold text-sm"><span>Unbilled order total</span><strong>₹{selected.order.grandTotal.toFixed(2)}</strong></div></div>
    </div></div>}
  </div>;
};
