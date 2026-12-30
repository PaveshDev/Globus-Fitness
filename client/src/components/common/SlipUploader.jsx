import { useState } from 'react'
import Icon from './Icon.jsx'

export default function SlipUploader({ onUpload, busy, title = 'Upload Payment Proof' }) {
  const [file, setFile] = useState(null)
  const [reading, setReading] = useState(false)
  const [preview, setPreview] = useState(null)
  const [reference, setReference] = useState('')
  const [error, setError] = useState('')
  const [dragOver, setDragOver] = useState(false)

  function handleFile(selected) {
    if (!selected) return
    setError('')
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf']
    if (!allowed.includes(selected.type)) {
      setError('Please choose an image (PNG, JPG, WEBP) or a PDF document.')
      return
    }
    if (!selected.size) {
      setError('This file is empty. Please choose another receipt.')
      return
    }
    if (selected.size > 10 * 1024 * 1024) {
      setError('File size exceeds the 10MB limit. Please choose a smaller file.')
      return
    }
    setFile(selected)
    if (selected.type.startsWith('image/')) {
      const reader = new FileReader()
      reader.onload = (e) => setPreview(e.target.result)
      reader.readAsDataURL(selected)
    } else {
      setPreview('pdf')
    }
  }

  function handleDrop(e) {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer.files?.[0]) {
      handleFile(e.dataTransfer.files[0])
    }
  }

  function clearFile() {
    setFile(null)
    setPreview(null)
    setError('')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy || reading) return
    if (!file) {
      setError('Please attach your payment receipt or slip before submitting.')
      return
    }
    setError('')
    setReading(true)
    const reader = new FileReader()
    reader.onloadend = () => setReading(false)
    reader.onload = async () => {
      try {
        await onUpload({
          fileData: reader.result.replace(/^data:image\/jpg;/i, 'data:image/jpeg;'),
          fileName: file.name,
          reference: reference.trim() || 'Online Bank Transfer / Slip Upload',
        })
      } catch (err) {
        setError(err.message || 'Failed to upload payment proof.')
      }
    }
    reader.onerror = () => setError('Could not read the selected file.')
    reader.readAsDataURL(file)
  }

  return (
    <div className="slip-uploader-box">
      <h4 className="slip-uploader-title">{title}</h4>
      <p className="slip-uploader-subtitle">
        Attach a screenshot, camera photo, or PDF slip of your completed bank transfer or CDM deposit.
      </p>

      {!file ? (
        <label 
          className={`slip-dropzone ${dragOver ? 'is-dragover' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <input 
            type="file" 
            accept="image/png,image/jpeg,image/webp,application/pdf" 
            onChange={(e) => { handleFile(e.target.files?.[0]); e.target.value = '' }}
            disabled={busy}
            className="sr-only"
          />
          <div className="dropzone-content">
            <span className="dropzone-icon">📄</span>
            <strong className="dropzone-text">Click to choose file or drag &amp; drop</strong>
            <span className="dropzone-hint">PNG, JPG, WEBP, or PDF (Up to 10MB)</span>
          </div>
        </label>
      ) : (
        <div className="slip-preview-card">
          {preview === 'pdf' ? (
            <div className="pdf-preview-box">
              <span className="pdf-badge">PDF DOCUMENT</span>
              <strong className="file-name">{file.name}</strong>
              <span className="file-size">({(file.size / 1024).toFixed(0)} KB)</span>
            </div>
          ) : (
            <div className="image-preview-box">
              <img src={preview} alt="Slip Preview" className="preview-thumbnail" />
              <div className="preview-meta">
                <strong className="file-name">{file.name}</strong>
                <span className="file-size">({(file.size / 1024).toFixed(0)} KB)</span>
              </div>
            </div>
          )}
          <button type="button" className="button-remove-slip" onClick={clearFile} disabled={busy || reading} title="Remove file">
            <Icon name="close" />
            <span>Remove</span>
          </button>
        </div>
      )}

      <div className="field-group" style={{ marginTop: '16px' }}>
        <label htmlFor="slip-reference">Transaction Reference / Remarks (Optional)</label>
        <input 
          id="slip-reference"
          type="text" 
          placeholder="e.g. BOC Ref 994821"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          disabled={busy}
          maxLength={100}
          minLength={3}
        />
      </div>

      {error && <p className="form-status error" role="alert">{error}</p>}

      <button 
        type="button" 
        className="button button-primary button-submit-slip" 
        disabled={busy || reading || !file}
        onClick={handleSubmit}
      >
        {busy ? 'Uploading & Submitting…' : 'Submit Payment Proof for Verification'}
        <Icon name="arrow" />
      </button>
    </div>
  )
}
