import { CERT_PROGRAMME_TITLE, CERT_SECONDARY_TITLE } from '../../lib/constants'
import { useState, useEffect } from 'react'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { useAuth } from '../../contexts/AuthContext'
import { useSettings } from '../../contexts/SettingsContext'
import { Button, Alert, Spinner } from '../../components/ui'
import { Award, Download, CheckCircle2, Lock } from 'lucide-react'
import { jsPDF } from 'jspdf'
import type { CertificateRecord } from '../../types'

function randomBase36(len: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const arr = new Uint8Array(len)
  crypto.getRandomValues(arr)
  return Array.from(arr).map(b => chars[b % chars.length]).join('')
}


async function fetchImageDataUrl(url?: string): Promise<string | null> {
  if (!url) return null
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(new Error('Could not read image'))
      reader.readAsDataURL(blob)
    })
  } catch {
    return null
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function placeLogo(pdf: any, dataUrl: string, x: number, y: number, w: number, h: number) {
  try {
    const props = pdf.getImageProperties(dataUrl)
    const scale = Math.min(w / props.width, h / props.height)
    const dw = props.width * scale
    const dh = props.height * scale
    pdf.addImage(dataUrl, props.fileType, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
  } catch (e) {
    console.error('Could not place logo on certificate', e)
  }
}

// ── Certificate design (light theme) ──────────────────────────────────────────
type RGB = [number, number, number]
const NAVY: RGB = [18, 48, 74]
const SLATE: RGB = [62, 86, 110]
const GOLD: RGB = [200, 160, 40]
const GOLD_DARK: RGB = [150, 110, 8]
const GREEN: RGB = [46, 125, 50]
const PT = 0.3528 // millimetres per point

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pdf = any

/** Shrinks the font (never below minSize) until one line fits maxW. Returns the size used. */
function fitLine(pdf: Pdf, text: string, maxW: number, size: number, minSize: number): number {
  let s = size
  pdf.setFontSize(s)
  while (s > minSize && pdf.getTextWidth(text) > maxW) {
    s -= 0.5
    pdf.setFontSize(s)
  }
  return s
}

/** Centred, wrapped text that shrinks until it fits in maxLines. Returns the y of the last line. */
function paragraph(
  pdf: Pdf, text: string, cx: number, y: number, maxW: number,
  size: number, minSize: number, maxLines: number,
): number {
  let s = size
  pdf.setFontSize(s)
  let lines: string[] = pdf.splitTextToSize(text, maxW)
  while (lines.length > maxLines && s > minSize) {
    s -= 0.5
    pdf.setFontSize(s)
    lines = pdf.splitTextToSize(text, maxW)
  }
  const lineH = s * PT * 1.4
  lines.forEach((line, i) => pdf.text(line, cx, y + i * lineH, { align: 'center' }))
  return y + (lines.length - 1) * lineH
}

/** Centred title on one line if it fits, otherwise split into two evenly balanced lines. */
function balancedTitle(pdf: Pdf, text: string, cx: number, y: number, maxW: number, size: number, minSize: number): number {
  const words = text.split(/\s+/)
  let s = size
  let lines: string[] = [text]
  for (;;) {
    pdf.setFontSize(s)
    lines = [text]
    if (pdf.getTextWidth(text) > maxW * 0.8 && words.length > 1) {
      let bestW = Infinity
      for (let i = 1; i < words.length; i++) {
        const a = words.slice(0, i).join(' ')
        const b = words.slice(i).join(' ')
        const w = Math.max(pdf.getTextWidth(a), pdf.getTextWidth(b))
        if (w < bestW) { bestW = w; lines = [a, b] }
      }
    }
    const widest = Math.max(...lines.map(l => pdf.getTextWidth(l)))
    if (widest <= maxW || s <= minSize) break
    s -= 0.5
  }
  const lineH = s * PT * 1.4
  lines.forEach((l, i) => pdf.text(l, cx, y + i * lineH, { align: 'center' }))
  return y + (lines.length - 1) * lineH
}

function drawCertPDF(
  certRecord: CertificateRecord,
  settings: ReturnType<typeof useSettings>['settings'],
  logos: { raissat: string | null; leadSignature: string | null; partnerSignature: string | null } =
    { raissat: null, leadSignature: null, partnerSignature: null },
): jsPDF {
  const cs = settings.certificateSettings
  const pdf: Pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const W = 297, H = 210, cx = W / 2

  // White background
  pdf.setFillColor(255, 255, 255)
  pdf.rect(0, 0, W, H, 'F')

  // Soft decorative circles
  pdf.setGState(pdf.GState({ opacity: 0.07 }))
  pdf.setFillColor(...GREEN)
  pdf.ellipse(30, 25, 55, 55, 'F')
  pdf.setGState(pdf.GState({ opacity: 0.1 }))
  pdf.setFillColor(...GOLD)
  pdf.ellipse(W - 20, H - 15, 70, 70, 'F')
  pdf.setGState(pdf.GState({ opacity: 1 }))

  // Top gold bar, bottom green bar, double frame
  pdf.setFillColor(...GOLD)
  pdf.rect(0, 0, W, 3, 'F')
  pdf.setFillColor(...GREEN)
  pdf.rect(0, H - 2, W, 2, 'F')
  pdf.setDrawColor(...GOLD)
  pdf.setLineWidth(0.9)
  pdf.rect(8, 8, W - 16, H - 16, 'S')
  pdf.setDrawColor(185, 197, 208)
  pdf.setLineWidth(0.25)
  pdf.rect(10.5, 10.5, W - 21, H - 21, 'S')

  // ── RAISSAT logo (centred at the top) ────────────────────────────────────────
  if (logos.raissat) {
    placeLogo(pdf, logos.raissat, cx - 22, 13, 44, 20)
  } else {
    pdf.setFont('helvetica', 'bold')
    pdf.setFontSize(18)
    pdf.setTextColor(...NAVY)
    pdf.text('RAISSAT', cx, 24, { align: 'center' })
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(...SLATE)
    pdf.text('Community Impact Project', cx, 30, { align: 'center' })
  }

  // ── Title ────────────────────────────────────────────────────────────────────
  pdf.setFont('helvetica', 'bold')
  pdf.setTextColor(...NAVY)
  fitLine(pdf, cs.titleText, 240, 24, 13)
  pdf.text(cs.titleText, cx, 45, { align: 'center' })
  pdf.setDrawColor(...GOLD)
  pdf.setLineWidth(0.8)
  pdf.line(cx - 70, 50, cx + 70, 50)

  // ── "This is awarded to" ─────────────────────────────────────────────────────
  pdf.setFont('helvetica', 'normal')
  pdf.setTextColor(...SLATE)
  fitLine(pdf, cs.awardedToLabel, 200, 12, 8)
  pdf.text(cs.awardedToLabel, cx, 59, { align: 'center' })

  // ── Recipient name ───────────────────────────────────────────────────────────
  const name = certRecord.nameAtIssuance
  pdf.setFont('helvetica', 'bold')
  pdf.setTextColor(...GOLD_DARK)
  fitLine(pdf, name, 250, 36, 18)
  pdf.text(name, cx, 74, { align: 'center' })
  const half = Math.min(125, pdf.getTextWidth(name) / 2 + 12)
  pdf.setDrawColor(...GOLD)
  pdf.setLineWidth(0.5)
  pdf.line(cx - half, 78.5, cx + half, 78.5)

  // ── Body ─────────────────────────────────────────────────────────────────────
  pdf.setFont('helvetica', 'normal')
  pdf.setTextColor(...SLATE)
  const bodyEnd = paragraph(pdf, cs.bodyText, cx, 89, 245, 13.5, 9, 2)

  // ── Programme title (from Settings; shortened default) ───────────────────────
  const programmeTitle = (cs.programmeTitleText ?? '').trim() || CERT_PROGRAMME_TITLE
  pdf.setFont('helvetica', 'bold')
  pdf.setTextColor(...NAVY)
  const progEnd = balancedTitle(pdf, programmeTitle, cx, bodyEnd + 12, 255, 18, 12)

  // ── Organiser, date and place ────────────────────────────────────────────────
  pdf.setFont('helvetica', 'normal')
  pdf.setTextColor(...SLATE)
  const orgEnd = paragraph(
    pdf,
    'Organized by the Research Applied Institute for Sustainability in Science, Agriculture and Technology (RAISSAT)',
    cx, progEnd + 11.5, 255, 12, 8.5, 2,
  )
  pdf.setFont('helvetica', 'bold')
  pdf.setTextColor(...NAVY)
  fitLine(pdf, `${certRecord.programmeDate} · ${certRecord.programmeLocation}`, 255, 13, 8)
  pdf.text(`${certRecord.programmeDate} · ${certRecord.programmeLocation}`, cx, orgEnd + 8, { align: 'center' })

  // ── Topics covered ───────────────────────────────────────────────────────────
  pdf.setFont('helvetica', 'italic')
  pdf.setTextColor(...SLATE)
  paragraph(pdf, `Covering: ${cs.coveringTopics}`, cx, orgEnd + 18, 250, 11, 8, 3)

  // ── Signatures: primary (left) and secondary (right) ─────────────────────────
  const sigY = 172
  const real = (v?: string) => !!v && v.trim() !== '' && !v.trim().startsWith('[')
  const signBlock = (centreX: number, signer: string, title: string, signature: string | null) => {
    if (signature) placeLogo(pdf, signature, centreX - 30, sigY - 19, 60, 18)
    pdf.setDrawColor(110, 125, 140)
    pdf.setLineWidth(0.4)
    pdf.line(centreX - 45, sigY, centreX + 45, sigY)
    let ty = sigY + 6.5
    if (signer) {
      pdf.setFont('helvetica', 'bold')
      pdf.setTextColor(...NAVY)
      fitLine(pdf, signer, 90, 11.5, 8)
      pdf.text(signer, centreX, ty, { align: 'center' })
      ty += 5.5
    }
    if (title) {
      pdf.setFont('helvetica', 'normal')
      pdf.setTextColor(...SLATE)
      fitLine(pdf, title, 90, 9.5, 7)
      pdf.text(title, centreX, ty, { align: 'center' })
    }
  }
  signBlock(
    68,
    real(cs.projectLeadName) ? cs.projectLeadName : '',
    real(cs.projectLeadTitle) ? cs.projectLeadTitle : '',
    logos.leadSignature,
  )
  signBlock(
    W - 68,
    real(cs.partnerSignatoryName) ? cs.partnerSignatoryName : '',
    real(cs.partnerSignatoryTitle) ? cs.partnerSignatoryTitle : CERT_SECONDARY_TITLE,
    logos.partnerSignature,
  )

  // ── Gold seal ────────────────────────────────────────────────────────────────
  const sx = cx
  const sy = 179
  pdf.setGState(pdf.GState({ opacity: 0.22 }))
  pdf.setFillColor(...GOLD)
  pdf.ellipse(sx, sy, 13.5, 13.5, 'F')
  pdf.setGState(pdf.GState({ opacity: 1 }))
  pdf.setDrawColor(...GOLD)
  pdf.setLineWidth(1)
  pdf.ellipse(sx, sy, 13.5, 13.5, 'S')
  pdf.setLineWidth(0.3)
  pdf.ellipse(sx, sy, 11.5, 11.5, 'S')
  pdf.setFont('helvetica', 'bold')
  pdf.setTextColor(...GOLD_DARK)
  pdf.setFontSize(7)
  pdf.text('COMPLETION', sx, sy - 0.5, { align: 'center' })
  pdf.setFontSize(8.5)
  pdf.text('RAISSAT', sx, sy + 5, { align: 'center' })

  // ── Certificate ID ───────────────────────────────────────────────────────────
  pdf.setFont('helvetica', 'normal')
  pdf.setFontSize(8)
  pdf.setTextColor(...SLATE)
  pdf.text(`Certificate ID: ${certRecord.certificateId}`, cx, 196.5, { align: 'center' })

  return pdf as unknown as jsPDF
}

export default function CertificatePage() {
  const { profile } = useAuth()
  const { settings } = useSettings()
  const [certRecord, setCertRecord] = useState<CertificateRecord | null>(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const [preComplete, setPreComplete] = useState(false)
  const [postComplete, setPostComplete] = useState(false)

  useEffect(() => {
    if (!profile) return
    async function loadStatus() {
      const [certSnap, preSnap, postSnap] = await Promise.all([
        getDoc(doc(db, 'certificates', profile!.uid)),
        getDoc(doc(db, 'surveyResponses', `${profile!.uid}_pre`)),
        getDoc(doc(db, 'surveyResponses', `${profile!.uid}_post`)),
      ])
      if (certSnap.exists()) setCertRecord(certSnap.data() as CertificateRecord)
      setPreComplete(preSnap.exists())
      setPostComplete(postSnap.exists())
      setLoading(false)
    }
    loadStatus()
  }, [profile])

  const isEligible =
    preComplete && postComplete &&
    settings.certificatePhaseState === 'open' &&
    (!certRecord || certRecord.status === 'issued')

  const generateAndDownload = async (record: CertificateRecord) => {
    const [raissat, leadSignature, partnerSignature] = await Promise.all([
      fetchImageDataUrl(settings.raiissatLogoUrl),
      fetchImageDataUrl(settings.certificateSettings.projectLeadSignatureUrl),
      fetchImageDataUrl(settings.certificateSettings.partnerSignatureUrl),
    ])
    const pdf = drawCertPDF(record, settings, { raissat, leadSignature, partnerSignature })
    pdf.save(`Certificate_${record.participantId}_${record.certificateId}.pdf`)
  }

  const handleGenerate = async () => {
    if (!profile || !isEligible) return
    setGenerating(true)
    setError('')
    try {
      let record = certRecord
      if (!record) {
        const certId = `${settings.certificateSettings.idPrefix}-${new Date().getFullYear()}-${randomBase36(6)}`
        const now = new Date().toISOString()
        const newRecord: CertificateRecord = {
          certificateId: certId,
          participantId: profile.participantId,
          uid: profile.uid,
          nameAtIssuance: profile.fullName,
          issueTimestamp: now,
          programmeTitle: settings.programmeTitle,
          programmeDate: settings.programmeDate,
          programmeLocation: settings.programmeLocation,
          collaboratorName: settings.collaboratorName,
          templateVersion: settings.certificateSettings.templateVersion,
          status: 'issued',
        }
        await setDoc(doc(db, 'certificates', profile.uid), newRecord)
        setCertRecord(newRecord)
        record = newRecord
      }
      await generateAndDownload(record)
    } catch (e: unknown) {
      const code = (e as { code?: string }).code
      if (code === 'permission-denied') {
        setError('Certificate generation was blocked. Ensure both assessments are complete and the certificate phase is open.')
      } else {
        setError('Failed to generate certificate. Please try again.')
        console.error(e)
      }
    } finally {
      setGenerating(false)
    }
  }

  if (!profile) return <Spinner />
  if (loading) return <div className="max-w-2xl mx-auto px-4 py-12"><Spinner /></div>

  return (
    <main className="max-w-2xl mx-auto px-4 sm:px-6 py-8">
      <div className="mb-8 text-center">
        <Award className="w-14 h-14 text-[#D4AF37] mx-auto mb-3" aria-hidden="true" />
        <h1 className="text-2xl font-bold text-[#12304A]">Certificate of Completion</h1>
        <p className="text-sm text-[#5A6472] mt-1 max-w-md mx-auto">{settings.programmeTitle}</p>
      </div>

      {error && <div className="mb-5"><Alert variant="error">{error}</Alert></div>}

      {certRecord?.status === 'revoked' && (
        <div className="mb-5">
          <Alert variant="error" title="Certificate Revoked">
            Your certificate has been revoked. Please contact the project administrator.
          </Alert>
        </div>
      )}

      {certRecord?.status === 'issued' && (
        <div className="bg-white border border-[#DDE3E7] rounded-xl p-6 mb-5 shadow-sm">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-[#2E7D32] flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[#12304A]">Certificate Issued</p>
              <p className="text-sm text-[#5A6472] mt-1">
                Certificate ID: <span className="font-mono text-[#12304A]">{certRecord.certificateId}</span>
              </p>
              <p className="text-sm text-[#5A6472]">
                Issued: {new Date(certRecord.issueTimestamp).toLocaleDateString()}
              </p>
            </div>
          </div>
          <div className="mt-4">
            <Button variant="primary" loading={generating}
              onClick={() => { setGenerating(true); generateAndDownload(certRecord).finally(() => setGenerating(false)) }}>
              <Download className="w-4 h-4" /> Download Certificate
            </Button>
          </div>
        </div>
      )}

      <div className="bg-white border border-[#DDE3E7] rounded-xl p-6 space-y-3">
        <h2 className="text-sm font-bold text-[#12304A] mb-3">Eligibility Requirements</h2>
        {[
          { label: 'Pre-Training Assessment completed', met: preComplete },
          { label: 'Post-Training Assessment completed', met: postComplete },
          { label: 'Certificate phase is open', met: settings.certificatePhaseState === 'open' },
        ].map(req => (
          <div key={req.label} className="flex items-center gap-3 text-sm">
            {req.met
              ? <CheckCircle2 className="w-4 h-4 text-[#2E7D32] flex-shrink-0" />
              : <Lock className="w-4 h-4 text-[#5A6472] flex-shrink-0" />}
            <span className={req.met ? 'text-[#12304A]' : 'text-[#5A6472]'}>{req.label}</span>
          </div>
        ))}
      </div>

      {!certRecord && (
        <div className="mt-6">
          {isEligible ? (
            <Button variant="primary" size="lg" loading={generating} onClick={handleGenerate} className="w-full">
              <Award className="w-5 h-5" />
              {generating ? 'Generating Certificate…' : 'Generate & Download Certificate'}
            </Button>
          ) : (
            <div className="bg-[#F9FBF9] border border-[#DDE3E7] rounded-xl p-4 text-center text-sm text-[#5A6472]">
              Complete all requirements above to generate your certificate.
            </div>
          )}
        </div>
      )}
    </main>
  )
}
