import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { FileSpreadsheet, FileText, CalendarDays, Clock, MapPin, Receipt } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { apiFetch } from '../utils/api';

// ── utils ──────────────────────────────────────────────────────────────────
const euro = (n) =>
  new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(n ?? 0);

const MESI_IT = [
  'Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno',
  'Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre',
];

const nomeMese = (yyyymm) => {
  if (!yyyymm) return '';
  const [y, m] = yyyymm.split('-');
  return `${MESI_IT[+m - 1]} ${y}`;
};

const fmtData = (d) => {
  if (!d) return '—';
  const [y, m, dd] = d.split('-');
  return new Date(Date.UTC(+y, +m - 1, +dd)).toLocaleDateString('it-IT', {
    day: 'numeric', month: 'short',
  });
};

function getPrevMonthYYYYMM() {
  const d = new Date();
  const y = d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
  const m = d.getMonth() === 0 ? 12 : d.getMonth();
  return `${y}-${String(m).padStart(2, '0')}`;
}

// ── export Excel ──────────────────────────────────────────────────────────
function exportExcel(dati) {
  const rows = dati.lezioni.map((l) => ({
    Data: l.data,
    'Inizio': l.ora_inizio,
    'Fine': l.ora_fine,
    Allievo: l.allievo,
    Aula: l.aula,
    Stato: l.stato === 'svolta' ? 'Svolta' : l.stato === 'annullata' ? 'Annullata' : l.stato ?? '—',
    'Ore': l.ore,
    'Compenso (€)': l.compenso,
  }));

  // riga totali
  rows.push({
    Data: '',
    Inizio: '',
    Fine: '',
    Allievo: 'TOTALE',
    Aula: '',
    Stato: '',
    Ore: dati.oreTotali,
    'Compenso (€)': dati.compensoTotale,
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [10,8,8,22,10,12,6,12].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, nomeMese(dati.mese));
  XLSX.writeFile(wb, `rimborso_${dati.mese}.xlsx`);
}

// ── export PDF ────────────────────────────────────────────────────────────
function exportPdf(dati) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const titolo = `Rimborso ${nomeMese(dati.mese)}`;

  doc.setFontSize(16);
  doc.setTextColor(30, 30, 30);
  doc.text(titolo, 40, 44);

  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`Tariffa: ${euro(dati.tariffaOraria)}/ora  ·  Lezioni: ${dati.lezioniSvolte}  ·  Ore totali: ${dati.oreTotali}  ·  Totale: ${euro(dati.compensoTotale)}`, 40, 64);

  autoTable(doc, {
    startY: 80,
    head: [['Data', 'Orario', 'Allievo', 'Aula', 'Stato', 'Ore', 'Compenso']],
    body: dati.lezioni.map(l => [
      fmtData(l.data),
      `${l.ora_inizio}–${l.ora_fine}`,
      l.allievo,
      l.aula,
      l.stato === 'svolta' ? 'Svolta' : l.stato === 'annullata' ? 'Annullata' : l.stato ?? '—',
      l.ore.toFixed(2),
      euro(l.compenso),
    ]),
    foot: [['', '', '', '', 'Totale', dati.oreTotali.toFixed(2), euro(dati.compensoTotale)]],
    styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [188, 55, 63] },
    footStyles: { fillColor: [241, 245, 249], textColor: [30, 30, 30], fontStyle: 'bold' },
    theme: 'striped',
    margin: { left: 40, right: 40 },
  });

  doc.save(`rimborso_${dati.mese}.pdf`);
}

// ── Ricevuta acconto PDF (fedele al fac-simile) ───────────────────────────
async function generaRicevutaAcconto({ ins, dati, insegnanteId }) {
  // Numero progressivo
  let numero = 1;
  try {
    const r = await apiFetch(`/api/insegnanti/${insegnanteId}/prossimo-numero-ricevuta`);
    numero = r.numero ?? 1;
  } catch {}

  const lordo = dati.compensoTotale;
  const ritenuta = Math.round(lordo * 0.20 * 100) / 100;
  const netto = Math.round((lordo - ritenuta) * 100) / 100;

  const oggi = new Date();
  const dataStr = oggi.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric' });

  const fmtEuro = (n) => `Euro ${new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2 }).format(n)}`;
  const nomeCompleto = `${ins.cognome || ''} ${ins.nome || ''}`.trim();
  const progetto = ins.progetto_ricevuta || '';
  const iban = ins.iban || '';

  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = 595.28;
  const ml = 50; const mr = 50; const cw = W - ml - mr;

  const headerBg = [139, 35, 45]; // bordeaux come nel fac-simile
  const textDark = [30, 30, 30];
  const textLight = [255, 255, 255];

  let y = 50;

  const sectionHeader = (label) => {
    doc.setFillColor(...headerBg);
    doc.rect(ml, y, cw, 20, 'F');
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...textLight);
    doc.text(` ${label}`, ml + 4, y + 13.5);
    doc.setTextColor(...textDark);
    y += 20;
  };

  const row = (label, value, bold = false) => {
    doc.setFontSize(10);
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setTextColor(...textDark);
    doc.text(label, ml, y + 12);
    doc.setFont('helvetica', 'normal');
    doc.text(value, ml + 140, y + 12);
    y += 20;
  };

  // ── Dati del documento ──
  sectionHeader('DATI DEL DOCUMENTO');
  y += 6;
  row('Ricevuta n.', String(numero).padStart(3, '0'), true);
  row('Data emissione', dataStr, true);
  row('Modalità di pagamento', 'Bonifico Bancario', true);
  row('IBAN', iban, true);
  y += 10;

  // ── Dati del prestatore ──
  sectionHeader('DATI DEL PRESTATORE');
  y += 6;
  row('Il/La sottoscritto/a', nomeCompleto, true);
  row('Nato/a a', '');
  row('Residente in', '');
  row('Codice fiscale', '');
  y += 10;

  // ── Dati del committente ──
  sectionHeader('DATI DEL COMMITTENTE');
  y += 6;
  row('Committente / Ragione sociale', 'AMA Academy of Musical Arts', true);
  row('Sede / Indirizzo', 'Via Gabriele D\'Annunzio 19, Treviso(TV)', true);
  row('Codice fiscale', '94175420267', true);
  y += 10;

  // ── Testo della ricevuta ──
  sectionHeader('TESTO DELLA RICEVUTA');
  y += 10;
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...textDark);
  const intro = 'Il/La sottoscritto/a dichiara di aver svolto in favore del committente sopra indicato la seguente prestazione di lavoro autonomo occasionale:';
  const introLines = doc.splitTextToSize(intro, cw);
  doc.text(introLines, ml, y);
  y += introLines.length * 14 + 8;

  const ORDINALI = ['prima','seconda','terza','quarta','quinta','sesta','settima','ottava','nona','decima'];
  const ordinale = numero <= ORDINALI.length ? ORDINALI[numero - 1] : `${numero}ª`;
  const testoItalic = `prestazione autonoma occasionale relativa allo svolgimento della ${ordinale} tranche del ciclo di assistenza per il progetto '${progetto}'`;
  doc.setFont('helvetica', 'italic');
  const testoLines = doc.splitTextToSize(testoItalic, cw);
  doc.text(testoLines, ml, y);
  y += testoLines.length * 14 + 16;

  doc.setFont('helvetica', 'normal');
  doc.text('Compensi e trattenute:', ml, y);
  y += 12;

  // Tabella compensi
  autoTable(doc, {
    startY: y,
    head: [['Voce', 'Importo']],
    body: [
      ['Compenso lordo', fmtEuro(lordo)],
      ['Ritenuta d\'acconto 20%', fmtEuro(ritenuta)],
      ['Netto a pagare', fmtEuro(netto)],
    ],
    styles: { fontSize: 10, cellPadding: 6 },
    headStyles: { fillColor: headerBg, textColor: textLight, fontStyle: 'bold' },
    columnStyles: { 0: { cellWidth: 260 }, 1: { halign: 'right' } },
    theme: 'grid',
    margin: { left: ml, right: mr },
  });

  y = doc.lastAutoTable.finalY + 14;

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('Si richiede il pagamento secondo le modalità sopra indicate.', ml, y);
  y += 30;

  // Tabella luogo e firma
  autoTable(doc, {
    startY: y,
    head: [['Luogo e data', 'Firma del Rappresentante legale']],
    body: [[`Treviso, ${dataStr}`, 'AMA\n\n____________________________________']],
    styles: { fontSize: 10, cellPadding: 8 },
    headStyles: { fillColor: headerBg, textColor: textLight, fontStyle: 'bold', halign: 'center' },
    bodyStyles: { halign: 'center', minCellHeight: 50 },
    theme: 'grid',
    margin: { left: ml, right: mr },
  });

  // Registra la ricevuta nel DB
  try {
    await apiFetch(`/api/insegnanti/${insegnanteId}/ricevute`, {
      method: 'POST',
      body: JSON.stringify({
        numero,
        data_emissione: oggi.toISOString().slice(0, 10),
        compenso_lordo: lordo,
        mese_competenza: dati.mese,
      }),
    });
  } catch {}

  doc.save(`ricevuta_acconto_${nomeCompleto.replace(/ /g,'_')}_${dati.mese}.pdf`);
}

// ── componente ────────────────────────────────────────────────────────────
export default function CompensoInsegnante({ insegnanteId }) {
  const navigate   = useNavigate();
  const [mese, setMese]     = useState(getPrevMonthYYYYMM());
  const [dati, setDati]     = useState(null);
  const [loading, setLoading] = useState(false);
  const [errore, setErrore]  = useState(null);
  const [ins, setIns]       = useState(null);
  const [genRicevuta, setGenRicevuta] = useState(false);

  const calcola = useCallback(async () => {
    if (!insegnanteId) return;
    setLoading(true); setErrore(null);
    try {
      const [json, insData] = await Promise.all([
        apiFetch(`/api/insegnanti/${insegnanteId}/compenso?mese=${mese}`),
        apiFetch(`/api/insegnanti/${insegnanteId}`),
      ]);
      setDati(json);
      setIns(insData);
    } catch (e) {
      if (e?.status === 401 || e?.status === 403) { navigate('/login'); return; }
      setErrore(e.message || 'Errore nel calcolo.');
      setDati(null);
    } finally {
      setLoading(false);
    }
  }, [mese, insegnanteId, navigate]);

  useEffect(() => { calcola(); }, [calcola]);

  return (
    <div className="space-y-4">

      {/* Selettore mese */}
      <div className="bg-white border rounded-xl px-4 py-3">
        <label className="block text-xs font-medium text-n-600 mb-3">Mese di competenza</label>
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              const [y, m] = mese.split('-').map(Number);
              const d = new Date(y, m - 2, 1);
              setMese(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
            }}
            className="w-9 h-9 flex items-center justify-center rounded-xl border text-n-600 text-lg active:bg-n-100"
          >‹</button>

          <div className="flex-1 text-center">
            <p className="text-base font-semibold text-n-900">{nomeMese(mese)}</p>
          </div>

          <button
            onClick={() => {
              const [y, m] = mese.split('-').map(Number);
              const d = new Date(y, m, 1);
              setMese(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
            }}
            className="w-9 h-9 flex items-center justify-center rounded-xl border text-n-600 text-lg active:bg-n-100"
          >›</button>
        </div>
        <p className="text-xs text-n-300 mt-3">
          Solo lezioni <span className="font-medium text-n-600">svolte</span> nel mese selezionato.
        </p>
      </div>

      {errore && (
        <div className="bg-red-50 border border-red-100 text-red-700 rounded-xl p-4 text-sm">{errore}</div>
      )}

      {dati && (
        <>
          {/* KPI riepilogo */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-white border rounded-xl px-4 py-3">
              <p className="text-xs text-n-300 mb-1">Lezioni conteggiate</p>
              <p className="text-2xl font-bold text-n-900">{dati.lezioniSvolte}</p>
            </div>
            <div className="bg-white border rounded-xl px-4 py-3">
              <p className="text-xs text-n-300 mb-1">Ore totali</p>
              <p className="text-2xl font-bold text-n-900">{dati.oreTotali.toFixed(2)}</p>
            </div>
            <div className="bg-white border rounded-xl px-4 py-3">
              <p className="text-xs text-n-300 mb-1">Tariffa oraria</p>
              <p className="text-2xl font-bold text-n-900">{euro(dati.tariffaOraria)}</p>
            </div>
            <div className="bg-ama-500 rounded-xl px-4 py-3">
              <p className="text-xs text-blue-200 mb-1">Totale rimborso</p>
              <p className="text-2xl font-bold text-white">{euro(dati.compensoTotale)}</p>
            </div>
          </div>

          {/* Export */}
          {dati.lezioni.length > 0 && (
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => exportExcel(dati)}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-sm font-medium active:bg-emerald-100"
              >
                <FileSpreadsheet size={16} /> Excel
              </button>
              <button
                onClick={() => exportPdf(dati)}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-red-50 text-red-700 border border-red-200 rounded-xl text-sm font-medium active:bg-red-100"
              >
                <FileText size={16} /> PDF
              </button>
              {ins?.ricevuta_acconto_attiva && (
                <button
                  onClick={async () => {
                    setGenRicevuta(true);
                    try { await generaRicevutaAcconto({ ins, dati, insegnanteId }); }
                    catch (e) { alert('Errore generazione ricevuta: ' + e.message); }
                    finally { setGenRicevuta(false); }
                  }}
                  disabled={genRicevuta}
                  className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-50 text-amber-700 border border-amber-200 rounded-xl text-sm font-medium active:bg-amber-100 disabled:opacity-60"
                >
                  <Receipt size={16} /> {genRicevuta ? 'Generazione…' : 'Ricevuta acconto'}
                </button>
              )}
            </div>
          )}

          {/* Lista lezioni */}
          {dati.lezioni.length === 0 ? (
            <div className="bg-white border border-dashed rounded-xl p-8 text-center text-n-300 text-sm">
              Nessuna lezione da conteggiare in {nomeMese(dati.mese)}.
            </div>
          ) : (
            <div>
              <p className="text-xs font-semibold text-n-600 uppercase mb-2">
                Lezioni conteggiate — {nomeMese(dati.mese)}
              </p>
              <div className="bg-white border rounded-xl overflow-hidden">
                {dati.lezioni.map((l, i) => (
                  <div key={l.id ?? i} className={`px-4 py-3 ${i < dati.lezioni.length - 1 ? 'border-b border-gray-50' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-n-900 truncate">{l.allievo}</p>
                        <div className="flex items-center gap-3 mt-1 text-xs text-n-600 flex-wrap">
                          <span className="flex items-center gap-1">
                            <CalendarDays size={11} /> {fmtData(l.data)}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock size={11} /> {l.ora_inizio}–{l.ora_fine}
                          </span>
                          {l.aula && l.aula !== '—' && (
                            <span className="flex items-center gap-1">
                              <MapPin size={11} /> {l.aula}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold text-n-900">{euro(l.compenso)}</p>
                        <p className="text-xs text-n-300">{l.ore.toFixed(2)} h</p>
                      </div>
                    </div>
                  </div>
                ))}

                {/* riga totale */}
                <div className="px-4 py-3 bg-n-50 border-t flex items-center justify-between">
                  <span className="text-sm font-semibold text-gray-700">Totale</span>
                  <div className="text-right">
                    <p className="text-base font-bold text-blue-700">{euro(dati.compensoTotale)}</p>
                    <p className="text-xs text-n-300">{dati.oreTotali.toFixed(2)} h</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
