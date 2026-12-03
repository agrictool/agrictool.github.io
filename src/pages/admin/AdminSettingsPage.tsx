import { CERT_PROGRAMME_TITLE, CERT_SECONDARY_TITLE } from '../../lib/constants'
import { useState } from 'react'
import { doc, setDoc } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { uploadToCloudinary, validateImage } from '../../lib/cloudinary'
import { useAuth } from '../../contexts/AuthContext'
import { useSettings } from '../../contexts/SettingsContext'
import { Button, Alert, Input, Textarea, Spinner } from '../../components/ui'
import { Save, Upload, Settings2, Image as ImageIcon } from 'lucide-react'

export default function AdminSettingsPage() {
  const { loading } = useSettings()
  // Wait for saved settings to load so the form never starts from (and overwrites with) defaults
  if (loading) return <Spinner label="Loading settings…" />
  return <SettingsForm />
}

function SettingsForm() {
  const { profile } = useAuth()
  const { settings } = useSettings()
  const [saving, setSaving] = useState(false)
  const [success, setSuccess] = useState('')
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState<string | null>(null)

  const [form, setForm] = useState({
    programmeTitle:        settings.programmeTitle,
    programmeDate:         settings.programmeDate,
    programmeLocation:     settings.programmeLocation,
    collaboratorName:      settings.collaboratorName,
    projectDescription:    settings.projectDescription,
    contactEmail:          settings.contactEmail ?? '',
    contactPhone:          settings.contactPhone  ?? '',
    programmeTitleText:    settings.certificateSettings.programmeTitleText ?? CERT_PROGRAMME_TITLE,
    projectLeadName:       settings.certificateSettings.projectLeadName,
    projectLeadTitle:      settings.certificateSettings.projectLeadTitle,
    partnerSignatoryName:  settings.certificateSettings.partnerSignatoryName,
    partnerSignatoryTitle: settings.certificateSettings.partnerSignatoryTitle,
    idPrefix:              settings.certificateSettings.idPrefix,
    coveringTopics:        settings.certificateSettings.coveringTopics,
  })

  const set = (k: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm(f => ({ ...f, [k]: e.target.value }))

  const handleSave = async () => {
    if (!profile) return
    setSaving(true)
    setSuccess('')
    setError('')
    try {
      const now = new Date().toISOString()
      await setDoc(doc(db, 'programmeSettings', 'current'), {
        programmeTitle:       form.programmeTitle,
        programmeDate:        form.programmeDate,
        programmeLocation:    form.programmeLocation,
        collaboratorName:     form.collaboratorName,
        projectDescription:   form.projectDescription,
        contactEmail:         form.contactEmail  || null,
        contactPhone:         form.contactPhone  || null,
        certificateSettings: {
          programmeTitleText:   form.programmeTitleText.trim(),
          projectLeadName:      form.projectLeadName,
          projectLeadTitle:     form.projectLeadTitle,
          partnerSignatoryName:  form.partnerSignatoryName,
          partnerSignatoryTitle: form.partnerSignatoryTitle,
          idPrefix:             form.idPrefix,
          coveringTopics:       form.coveringTopics,
        },
        updatedAt:  now,
        updatedBy:  profile.uid,
      }, { merge: true })
      setSuccess('Settings saved successfully.')
      setTimeout(() => setSuccess(''), 4000)
    } catch (e) {
      const code = (e as { code?: string }).code
      setError(
        code === 'permission-denied'
          ? 'Save blocked: this account is not recognised as an admin in the database (check the admins collection).'
          : `Failed to save settings${code ? ` (${code})` : ''}. Please try again.`,
      )
      console.error(e)
    } finally {
      setSaving(false)
    }
  }

  const handleSignature = async (
    e: React.ChangeEvent<HTMLInputElement>,
    key: 'projectLeadSignatureUrl' | 'partnerSignatureUrl',
  ) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !profile) return
    const validationError = validateImage(file, 2)
    if (validationError) { setError(validationError); return }
    setUploading(key)
    setError('')
    try {
      const result = await uploadToCloudinary(file, 'signatures', `${key}-${Date.now()}`)
      await setDoc(doc(db, 'programmeSettings', 'current'), {
        certificateSettings: { [key]: result.url },
        updatedAt: new Date().toISOString(),
        updatedBy: profile.uid,
      }, { merge: true })
      setSuccess('Signature uploaded. It will appear on certificates.')
      setTimeout(() => setSuccess(''), 4000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.')
      console.error(err)
    } finally {
      setUploading(null)
    }
  }

  const removeSignature = async (key: 'projectLeadSignatureUrl' | 'partnerSignatureUrl') => {
    if (!profile) return
    try {
      await setDoc(doc(db, 'programmeSettings', 'current'), {
        certificateSettings: { [key]: '' },
        updatedAt: new Date().toISOString(),
        updatedBy: profile.uid,
      }, { merge: true })
    } catch (err) {
      console.error(err)
      setError('Could not remove the signature.')
    }
  }

  const handleLogoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    logoKey: 'raiissatLogo' | 'collaboratorLogo',
  ) => {
    const file = e.target.files?.[0]
    if (!file || !profile) return

    const validationError = validateImage(file, 2)
    if (validationError) { setError(validationError); return }

    setUploading(logoKey)
    setError('')
    try {
      // Unique name each time: unsigned Cloudinary uploads cannot overwrite an existing file
      const result = await uploadToCloudinary(file, 'settings', `${logoKey}-${Date.now()}`)
      await setDoc(doc(db, 'programmeSettings', 'current'), {
        [`${logoKey}Url`]: result.url,
        updatedAt: new Date().toISOString(),
        updatedBy: profile.uid,
      }, { merge: true })
      setSuccess(
        `${logoKey === 'raiissatLogo' ? 'RAISSAT' : 'Collaborator'} logo uploaded successfully.`,
      )
      setTimeout(() => setSuccess(''), 4000)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Upload failed.'
      setError(msg)
      console.error(e)
    } finally {
      setUploading(null)
      // Reset file input so same file can be re-selected if needed
      e.target.value = ''
    }
  }

  return (
    <div className="p-6 max-w-3xl space-y-8">
      <div>
        <h1 className="text-xl font-bold text-[#12304A]">Settings</h1>
        <p className="text-sm text-[#5A6472] mt-0.5">
          Configure programme details, logos, and certificate information.
        </p>
      </div>

      {success && <Alert variant="success">{success}</Alert>}
      {error   && <Alert variant="error">{error}</Alert>}

      {/* ── Programme Details ─────────────────────────────────────────────── */}
      <Section icon={Settings2} title="Programme Details">
        <Input
          label="Programme Title" required
          value={form.programmeTitle} onChange={set('programmeTitle')}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Programme Date" required
            value={form.programmeDate} onChange={set('programmeDate')}
            placeholder="e.g. 27th November 2026"
          />
          <Input
            label="Programme Location" required
            value={form.programmeLocation} onChange={set('programmeLocation')}
          />
        </div>
        <Input
          label="Collaborating Organisation" required
          value={form.collaboratorName} onChange={set('collaboratorName')}
        />
        <Textarea
          label="Project Description"
          value={form.projectDescription} onChange={set('projectDescription')}
          hint="Shown on the public homepage."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input
            label="Contact Email (public)" type="email"
            value={form.contactEmail} onChange={set('contactEmail')}
          />
          <Input
            label="Contact Phone (public)"
            value={form.contactPhone} onChange={set('contactPhone')}
          />
        </div>
      </Section>

      {/* ── Organisation Logos ────────────────────────────────────────────── */}
      <Section icon={ImageIcon} title="Organisation Logos">
        <p className="text-xs text-[#5A6472] -mt-2">
          Logos appear on the website header, footer, homepage and certificates. To add more collaborating organisations, use Admin → Collaborators. Preferred: square PNG with
          transparent background. Max 2 MB. JPG, PNG or WebP accepted.
          Images are stored on Cloudinary (free).
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {(
            [
              { key: 'raiissatLogo'     as const, label: 'RAISSAT Logo',      currentUrl: settings.raiissatLogoUrl      },
              { key: 'collaboratorLogo' as const, label: 'Collaborator Logo',  currentUrl: settings.collaboratorLogoUrl  },
            ] as const
          ).map(logo => (
            <div key={logo.key} className="border border-[#DDE3E7] rounded-lg p-4">
              <p className="text-xs font-medium text-[#12304A] mb-2">{logo.label}</p>

              {logo.currentUrl ? (
                <img
                  src={logo.currentUrl} alt={logo.label}
                  className="w-16 h-16 object-contain border border-[#DDE3E7] rounded mb-2"
                />
              ) : (
                <div className="w-16 h-16 bg-[#F9FBF9] border border-dashed border-[#DDE3E7] rounded flex items-center justify-center mb-2">
                  <span className="text-xs text-[#5A6472]">No logo</span>
                </div>
              )}

              <label className="cursor-pointer">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={e => handleLogoUpload(e, logo.key)}
                  className="sr-only"
                  disabled={!!uploading}
                />
                <span
                  className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5
                    border border-[#2E7D32] text-[#2E7D32] rounded
                    hover:bg-[#E8F5E9] transition-colors
                    ${uploading === logo.key ? 'opacity-50 pointer-events-none' : ''}`}
                >
                  <Upload className="w-3 h-3" />
                  {uploading === logo.key ? 'Uploading…' : 'Upload Logo'}
                </span>
              </label>
            </div>
          ))}
        </div>
      </Section>

      {/* ── Certificate Settings ──────────────────────────────────────────── */}
      <Section title="Certificate Settings">
        <Input
          label="Programme title printed on the certificate"
          value={form.programmeTitleText} onChange={set('programmeTitleText')}
          hint={`Default: ${CERT_PROGRAMME_TITLE}`}
        />

        {/* Primary signatory */}
        <div className="border border-[#DDE3E7] rounded-lg p-4 space-y-3">
          <p className="text-sm font-semibold text-[#12304A]">Primary signatory (left side)</p>
          <Input
            label="Full name" required
            value={form.projectLeadName} onChange={set('projectLeadName')}
          />
          <Input
            label="Title / position" required
            value={form.projectLeadTitle} onChange={set('projectLeadTitle')}
          />
          <SignatureUpload
            label="Digital signature (PNG with transparent background works best)"
            url={settings.certificateSettings.projectLeadSignatureUrl}
            uploading={uploading === 'projectLeadSignatureUrl'}
            disabled={!!uploading}
            onFile={e => handleSignature(e, 'projectLeadSignatureUrl')}
            onRemove={() => removeSignature('projectLeadSignatureUrl')}
          />
        </div>

        {/* Secondary signatory */}
        <div className="border border-[#DDE3E7] rounded-lg p-4 space-y-3">
          <p className="text-sm font-semibold text-[#12304A]">Secondary signatory (right side)</p>
          <Input
            label="Full name"
            value={form.partnerSignatoryName} onChange={set('partnerSignatoryName')}
            hint="Full name of the Director for Research Implementation. Leave empty to print the title only."
          />
          <Input
            label="Title / position"
            value={form.partnerSignatoryTitle} onChange={set('partnerSignatoryTitle')}
            hint={`Default: ${CERT_SECONDARY_TITLE}`}
          />
          <SignatureUpload
            label="Digital signature (optional)"
            url={settings.certificateSettings.partnerSignatureUrl}
            uploading={uploading === 'partnerSignatureUrl'}
            disabled={!!uploading}
            onFile={e => handleSignature(e, 'partnerSignatureUrl')}
            onRemove={() => removeSignature('partnerSignatureUrl')}
          />
        </div>

        <Input
          label="Certificate ID Prefix"
          value={form.idPrefix} onChange={set('idPrefix')}
          hint="Appears before the year and random suffix — e.g. DFS → DFS-2026-K7M4QX"
        />
        <Textarea
          label="Covering Topics Text"
          value={form.coveringTopics} onChange={set('coveringTopics')}
          hint="Appears on the certificate below the programme title."
        />
      </Section>

      <div className="flex justify-end">
        <Button variant="primary" size="lg" loading={saving} onClick={handleSave}>
          <Save className="w-4 h-4" /> Save All Settings
        </Button>
      </div>
    </div>
  )
}

/* ── Tiny section wrapper ──────────────────────────────────────────────────── */
function Section({
  title, icon: Icon, children,
}: {
  title: string
  icon?: React.ElementType
  children: React.ReactNode
}) {
  return (
    <section className="bg-white border border-[#DDE3E7] rounded-xl p-5 space-y-4">
      <h2 className="text-sm font-bold text-[#12304A] border-b border-[#DDE3E7] pb-2 flex items-center gap-2">
        {Icon && <Icon className="w-4 h-4 text-[#2E7D32]" aria-hidden="true" />}
        {title}
      </h2>
      {children}
    </section>
  )
}

/* ── Signature upload tile ─────────────────────────────────────────────────── */
function SignatureUpload({ label, url, uploading, disabled, onFile, onRemove }: {
  label: string
  url?: string
  uploading: boolean
  disabled: boolean
  onFile: (e: React.ChangeEvent<HTMLInputElement>) => void
  onRemove: () => void
}) {
  return (
    <div>
      <p className="text-xs font-medium text-[#12304A] mb-2">{label}</p>
      {url ? (
        <img src={url} alt="Signature preview" className="h-14 max-w-[220px] object-contain bg-white border border-[#DDE3E7] rounded mb-2 p-1" />
      ) : (
        <div className="h-14 w-40 bg-[#F9FBF9] border border-dashed border-[#DDE3E7] rounded flex items-center justify-center mb-2">
          <span className="text-xs text-[#5A6472]">No signature</span>
        </div>
      )}
      <div className="flex items-center gap-3">
        <label className="cursor-pointer">
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onFile} className="sr-only" disabled={disabled} />
          <span className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 border border-[#2E7D32] text-[#2E7D32] rounded hover:bg-[#E8F5E9] transition-colors ${uploading ? 'opacity-50 pointer-events-none' : ''}`}>
            <Upload className="w-3 h-3" /> {uploading ? 'Uploading…' : url ? 'Replace signature' : 'Upload signature'}
          </span>
        </label>
        {url && (
          <button type="button" onClick={onRemove} className="text-xs text-[#C62828] hover:underline">Remove</button>
        )}
      </div>
    </div>
  )
}
