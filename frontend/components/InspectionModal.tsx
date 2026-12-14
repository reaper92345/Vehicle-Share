"use client";

import React, { useState } from "react";
import { ClipboardCheck, CheckCircle2, AlertCircle } from "lucide-react";
import { SmoothModal, MagneticButton } from "./smoothui";

interface InspectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  equipmentId: number | string | null;
  equipmentTitle?: string;
  onInspectionSaved?: () => void;
}

export function InspectionModal({
  isOpen,
  onClose,
  equipmentId,
  equipmentTitle,
  onInspectionSaved,
}: InspectionModalProps) {
  const [inspectionType, setInspectionType] = useState("pre_rental");
  const [engineHours, setEngineHours] = useState("0");
  const [fuelLevel, setFuelLevel] = useState("100%");
  const [overallCondition, setOverallCondition] = useState("Operational");
  const [checklistPassed, setChecklistPassed] = useState(true);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!equipmentId) return;
    setError(null);
    setSubmitting(true);

    const token = localStorage.getItem("equipshare_token");
    if (!token) {
      setError("Authentication required.");
      setSubmitting(false);
      return;
    }

    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";
    try {
      const res = await fetch(`${apiUrl}/api/inspections`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          equipment_id: Number(equipmentId),
          inspection_type: inspectionType,
          engine_hours: Number(engineHours) || 0,
          fuel_level: fuelLevel,
          overall_condition: overallCondition,
          checklist_passed: checklistPassed,
          notes: notes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setSuccess(true);
        setTimeout(() => {
          setSuccess(false);
          setNotes("");
          onClose();
          if (onInspectionSaved) onInspectionSaved();
        }, 1200);
      } else {
        setError(data.error || "Failed to save inspection report.");
      }
    } catch {
      setError("Network error while saving inspection report.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SmoothModal
      isOpen={isOpen}
      onClose={onClose}
      title="Log Machinery Inspection"
      className="max-w-md"
    >
      {success ? (
        <div className="py-8 text-center space-y-3">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h4 className="text-lg font-bold text-slate-900">Inspection Recorded</h4>
          <p className="text-xs text-slate-500">
            Condition log saved for {equipmentTitle || "this equipment"}.
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Equipment</p>
            <p className="text-sm font-bold text-slate-900">{equipmentTitle || "Machinery"}</p>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Inspection Type</label>
              <select
                value={inspectionType}
                onChange={(e) => setInspectionType(e.target.value)}
                className="input text-xs"
              >
                <option value="pre_rental">Pre-Rental Check</option>
                <option value="post_return">Post-Return Handover</option>
                <option value="routine_maintenance">Routine Maintenance</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Engine Hours</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={engineHours}
                onChange={(e) => setEngineHours(e.target.value)}
                className="input text-xs tabular-nums"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Fuel Level</label>
              <select
                value={fuelLevel}
                onChange={(e) => setFuelLevel(e.target.value)}
                className="input text-xs"
              >
                <option value="100%">Full (100%)</option>
                <option value="75%">3/4 Tank (75%)</option>
                <option value="50%">Half Tank (50%)</option>
                <option value="25%">Low (25%)</option>
                <option value="Empty">Empty</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Overall Condition</label>
              <select
                value={overallCondition}
                onChange={(e) => setOverallCondition(e.target.value)}
                className="input text-xs"
              >
                <option value="Operational">Operational</option>
                <option value="Minor Wear">Minor Wear</option>
                <option value="Needs Service">Needs Service</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={checklistPassed}
              onChange={(e) => setChecklistPassed(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-brand-700"
            />
            <span className="text-xs font-semibold text-slate-800">
              Safety, hydraulics & brakes checklist passed
            </span>
          </label>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Inspector Notes (Optional)</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Hydraulic pressure normal, bucket teeth inspected, tracks tensioned..."
              className="input text-xs"
              maxLength={1000}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <MagneticButton
              type="submit"
              disabled={submitting}
              className="btn-primary text-xs px-4 py-2 rounded-xl flex items-center gap-1.5"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>{submitting ? "Saving..." : "Save Inspection Log"}</span>
            </MagneticButton>
          </div>
        </form>
      )}
    </SmoothModal>
  );
}
