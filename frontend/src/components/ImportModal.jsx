import { useState, useEffect } from 'react';
import { X, Upload, FileSpreadsheet, AlertCircle, CheckCircle2 } from 'lucide-react';
import { importTransactionsCsv } from '../api';

export default function ImportModal({ isOpen, onClose, onImportComplete }) {
  const [selectedFile, setSelectedFile] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedFile(null);
      setError('');
      setResult(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleFileChange = (e) => {
    const file = e.target.files?.[0] || null;
    setSelectedFile(file);
    setError('');
    setResult(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Please select a CSV file to import.');
      return;
    }

    setIsUploading(true);
    setError('');
    try {
      const data = await importTransactionsCsv(selectedFile);
      setResult(data);
      if (data.imported_count > 0 && onImportComplete) {
        await onImportComplete(data);
      }
    } catch (err) {
      setError(err.message || 'Failed to import CSV file.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-window budget-modal-window"
        role="dialog"
        aria-modal="true"
        aria-label="Import Transactions CSV"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h3 className="modal-title">Import Transactions (CSV)</h3>
            <p className="modal-subtitle">
              Required columns: <code>title, amount, type, category, date</code>
            </p>
          </div>
          <button className="modal-close-btn" onClick={onClose} aria-label="Close modal">
            <X size={20} />
          </button>
        </div>

        {error && (
          <div className="form-error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        <form className="modal-form" onSubmit={handleSubmit}>
          <label className="import-dropzone" htmlFor="csv-file-input">
            <FileSpreadsheet size={28} className="import-dropzone-icon" />
            <span className="import-dropzone-title">
              {selectedFile ? selectedFile.name : 'Choose a .csv file to upload'}
            </span>
            <span className="import-dropzone-hint">
              Optional column: <code>description</code> • Dates must be <code>YYYY-MM-DD</code>
            </span>
            <input
              id="csv-file-input"
              type="file"
              accept=".csv,text/csv"
              className="import-file-input"
              onChange={handleFileChange}
            />
          </label>

          {result && (
            <div className="import-result-box">
              <div className="import-result-summary">
                <span className="import-stat success">
                  <CheckCircle2 size={15} /> {result.imported_count} imported
                </span>
                <span className="import-stat skipped">
                  <AlertCircle size={15} /> {result.skipped_count} skipped
                </span>
              </div>

              {result.errors && result.errors.length > 0 && (
                <div className="import-errors-list">
                  {result.errors.map((errItem, idx) => (
                    <div key={idx} className="import-error-row">
                      <strong>Row {errItem.row}:</strong> {errItem.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Close
            </button>
            <button type="submit" className="btn-primary" disabled={isUploading || !selectedFile}>
              <Upload size={16} />
              <span>{isUploading ? 'Importing...' : 'Upload & Import'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
