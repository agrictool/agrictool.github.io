import { useEffect, useState, useCallback, useMemo } from 'react'
import { collection, getDocs, getDoc, doc, setDoc, updateDoc, writeBatch } from 'firebase/firestore'
import { db } from '../../lib/firebase'
import { Badge, Button, Alert, Card, Spinner } from '../../components/ui'
import { Download, Eye, EyeOff, KeyRound, Copy, Sparkles } from 'lucide-react'
import { DEFAULT_LIMIT, MAX_SLOTS, hashCode, generateCodes } from '../../lib/invite'
import type { UserProfile } from '../../types'

interface Row {
  hash: string
  code: string
  used: boolean
  usedAt?: string
  addedAt?: string
  user?: UserProfile
}

interface Counter { count: number; limit: number }

function csvCell(v: unknown): string {
  let s = String(v ?? '')
  if (/^[=+\-@]/.test(s)) s = `'${s}`           // stop spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function saveFile(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename; a.click()
  URL.revokeObjectURL(url)
}

function downloadCsv(filename: string, headers: string[], lines: unknown[][]) {
  const body = [headers, ...lines].map(r => r.map(csvCell).join(',')).join('\r\n')
  saveFile(filename, '\uFEFF' + body, 'text/csv;charset=utf-8;')
}

const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString() : '—')
const fmtDay = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '—')

function batchText(codes: string[]): string {
  const when = new Date().toLocaleDateString()
  return `RAISSAT INVITATION CODES - NEW BATCH (${when})\nEach code works ONCE. Keep this list private.\n\n` +
    codes.map((c, i) => `${String(i + 1).padStart(2, '0')}  ${c}`).join('\n') + '\n'
}

export default function AdminInvitesPage() {
  const [rows, setRows] = useState<Row[]>([])
  const [counter, setCounter] = useState<Counter | null>(null)
  const [allUsers, setAllUsers] = useState<UserProfile[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [showCodes, setShowCodes] = useState(false)
  const [saving, setSaving] = useState(false)
  const [howMany, setHowMany] = useState('10')
  const [generated, setGenerated] = useState<string[] | null>(null)
  const [pasteText, setPasteText] = useState('')

  const load = useCallback(async () => {
    try {
      const [secrets, invites, users, ctr] = await Promise.all([
        getDocs(collection(db, 'inviteCodeSecrets')),
        getDocs(collection(db, 'inviteCodes')),
        getDocs(collection(db, 'users')),
        getDoc(doc(db, 'registrationCounter', 'state')),
      ])
      const inviteMap = new Map(invites.docs.map(d => [d.id, d.data() as { used: boolean; usedAt?: string }]))
      const userList = users.docs.map(d => d.data() as UserProfile)
      const byHash = new Map(userList.filter(u => u.inviteCodeHash).map(u => [u.inviteCodeHash as string, u]))
      const list: Row[] = secrets.docs.map(d => {
        const inv = inviteMap.get(d.id)
        const data = d.data() as { code: string; createdAt?: string }
        return {
          hash: d.id,
          code: data.code,
          used: !!inv?.used,
          usedAt: inv?.usedAt,
          addedAt: data.createdAt,
          user: byHash.get(d.id),
        }
      })
      list.sort((a, b) => (a.addedAt ?? '').localeCompare(b.addedAt ?? '') || a.code.localeCompare(b.code))
      setRows(list)
      setAllUsers(userList)
      if (ctr.exists()) {
        const d = ctr.data() as { count: number; limit?: number }
        setCounter({ count: d.count, limit: d.limit ?? DEFAULT_LIMIT })
      } else {
        setCounter(null)
      }
      setError('')
    } catch (e) {
      console.error(e)
      setError('Could not load invitation data. Publish the latest firestore.rules and check that your account is in the admins collection.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const stats = useMemo(() => {
    const total = rows.length
    const used = rows.filter(r => r.used).length
    const limit = counter?.limit ?? 0
    const registrations = counter?.count ?? used
    const invited = rows.filter(r => r.user).map(r => r.user as UserProfile)
    return {
      total, used, unused: total - used, limit, registrations,
      remaining: Math.max(0, limit - registrations),
      male: invited.filter(u => u.gender === 'Male').length,
      female: invited.filter(u => u.gender === 'Female').length,
    }
  }, [rows, counter])

  const pasted = useMemo(
    () => Array.from(new Set(pasteText.split(/[\s,;]+/).filter(t => /^[A-Z]{6}$/.test(t)))),
    [pasteText],
  )

  /** Saves codes, then opens exactly as many slots as there are codes in total. */
  const saveCodes = async (codes: string[]) => {
    setError(''); setSuccess('')
    setSaving(true)
    try {
      const existing = new Set(rows.map(r => r.hash))
      const items = await Promise.all(codes.map(async code => ({ code, hash: await hashCode(code) })))
      const todo = items.filter(i => !existing.has(i.hash))
      const total = rows.length + todo.length
      if (total < 1) { setError('Add at least one code.'); return }
      if (total > MAX_SLOTS) { setError(`The system supports at most ${MAX_SLOTS} codes.`); return }

      const now = new Date().toISOString()
      // Small batches keep every write inside Firestore's rule-evaluation limits
      for (let i = 0; i < todo.length; i += 8) {
        const batch = writeBatch(db)
        for (const { code, hash } of todo.slice(i, i + 8)) {
          batch.set(doc(db, 'inviteCodes', hash), { used: false, createdAt: now })
          batch.set(doc(db, 'inviteCodeSecrets', hash), { code, createdAt: now })
        }
        await batch.commit()
      }

      const counterRef = doc(db, 'registrationCounter', 'state')
      if (!counter) await setDoc(counterRef, { count: 0, limit: total })
      else if (total > counter.limit) await updateDoc(counterRef, { limit: total })

      setGenerated(null); setPasteText('')
      const skipped = items.length - todo.length
      setSuccess(
        `${todo.length} new code(s) saved${skipped ? ` (${skipped} already existed)` : ''}. ` +
        `Registration now has ${Math.max(total, counter?.limit ?? 0)} slots in total.`,
      )
      await load()
    } catch (e) {
      console.error(e)
      setError(`Saving failed (${(e as { code?: string }).code ?? (e instanceof Error ? e.message : 'unknown error')}). Nothing is lost — fix the problem and try again; codes already saved are skipped.`)
    } finally {
      setSaving(false)
    }
  }

  const handleGenerate = () => {
    setError(''); setSuccess('')
    const n = parseInt(howMany, 10)
    if (!Number.isInteger(n) || n < 1 || n > 200) { setError('Enter a number from 1 to 200.'); return }
    if (rows.length + n > MAX_SLOTS) { setError(`The system supports at most ${MAX_SLOTS} codes in total.`); return }
    try {
      setGenerated(generateCodes(n, rows.map(r => r.code)))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate codes.')
    }
  }

  const copyGenerated = async () => {
    if (!generated) return
    try {
      await navigator.clipboard.writeText(batchText(generated))
      setSuccess('Codes copied. Paste them somewhere safe before you leave this page.')
    } catch {
      setError('Copy was blocked by the browser. Use "Download list" instead.')
    }
  }

  const openAllSlots = async () => {
    setError(''); setSuccess('')
    setSaving(true)
    try {
      await updateDoc(doc(db, 'registrationCounter', 'state'), { limit: rows.length })
      setSuccess(`Registration now has ${rows.length} slots.`)
      await load()
    } catch (e) {
      console.error(e)
      setError(`Could not open the slots (${(e as { code?: string }).code ?? 'unknown error'}).`)
    } finally {
      setSaving(false)
    }
  }

  const exportRegistrations = () => {
    const codeByHash = new Map(rows.map(r => [r.hash, r.code]))
    const people = allUsers.filter(u => u.role === 'participant')
    downloadCsv(
      `registrations_${new Date().toISOString().slice(0, 10)}.csv`,
      ['Participant ID', 'Full Name', 'Email', 'Phone', 'Gender', 'Department', 'Level', 'Invitation Code', 'Registered At', 'Account Status'],
      people.map(u => [
        u.participantId, u.fullName, u.email, u.phone ?? '', u.gender ?? '', u.department, u.academicLevel,
        u.inviteCodeHash ? codeByHash.get(u.inviteCodeHash) ?? '' : '', u.createdAt, u.accountStatus,
      ]),
    )
  }

  const exportCodes = () => {
    downloadCsv(
      `invitation_codes_${new Date().toISOString().slice(0, 10)}.csv`,
      ['No', 'Invitation Code', 'Status', 'Added', 'Used At', 'Registered Name', 'Email', 'Gender'],
      rows.map((r, i) => [i + 1, r.code, r.used ? 'USED' : 'UNUSED', r.addedAt ?? '', r.usedAt ?? '', r.user?.fullName ?? '', r.user?.email ?? '', r.user?.gender ?? '']),
    )
  }

  if (loading) return <div className="p-6"><Spinner label="Loading…" /></div>

  const isOpen = counter !== null && counter.count < counter.limit

  return (
    <main className="w-full max-w-5xl px-4 sm:px-6 py-8">
      <h1 className="text-xl font-bold text-[#12304A] mb-1 flex items-center gap-2">
        <KeyRound className="w-5 h-5" /> Invitation Codes &amp; Registration
      </h1>
      <p className="text-sm text-[#5A6472] mb-5">
        Registration is invitation-only: each code works once. You decide how many slots are open — add codes
        whenever you need more places. Registration closes automatically when every opened slot is used.
      </p>

      {success && <div className="mb-4"><Alert variant="success">{success}</Alert></div>}
      {error && <div className="mb-4"><Alert variant="error">{error}</Alert></div>}

      <div className="mb-4">
        <Badge variant={isOpen ? 'green' : 'red'}>
          {counter === null ? 'NOT OPEN — add codes below to open registration' : isOpen ? `OPEN — ${stats.remaining} slot(s) left` : 'CLOSED — all slots used'}
        </Badge>
      </div>

      {counter !== null && rows.length > counter.limit && (
        <div className="mb-4">
          <Alert variant="warning">
            You have {rows.length} codes but only {counter.limit} slots are open, so only {counter.limit} people can register.
            <div className="mt-2">
              <Button size="sm" variant="primary" loading={saving} onClick={openAllSlots}>Open slots for all {rows.length} codes</Button>
            </div>
          </Alert>
        </div>
      )}

      {/* Statistics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
        {[
          ['Codes created', stats.total],
          ['Slots open', stats.limit],
          ['Used', stats.used],
          ['Unused codes', stats.unused],
          ['Slots remaining', stats.remaining],
          ['Male / Female', `${stats.male} / ${stats.female}`],
        ].map(([label, value]) => (
          <Card key={String(label)} className="p-3 text-center">
            <p className="text-xl font-bold text-[#12304A]">{value}</p>
            <p className="text-[11px] text-[#5A6472] mt-0.5">{label}</p>
          </Card>
        ))}
      </div>

      {/* Add codes */}
      <Card className="p-5 mb-6">
        <h2 className="text-sm font-bold text-[#12304A] mb-1">
          {rows.length === 0 ? 'Add your first invitation codes' : 'Open more slots'}
        </h2>
        <p className="text-xs text-[#5A6472] mb-4">
          Every code you add opens one more registration slot. Codes are hashed in your browser and stored in the
          database — never in the website files. Existing codes are never changed.
        </p>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="how-many" className="block text-xs font-medium text-[#12304A] mb-1">How many new codes?</label>
            <input
              id="how-many" type="number" min={1} max={200} value={howMany}
              onChange={e => setHowMany(e.target.value)}
              className="w-28 border border-[#DDE3E7] rounded px-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-[#2E7D32]"
            />
          </div>
          <Button variant="primary" onClick={handleGenerate} disabled={saving}>
            <Sparkles className="w-4 h-4" /> Generate codes
          </Button>
        </div>

        {generated && (
          <div className="mt-4 border border-[#2E7D32]/40 bg-[#E8F5E9] rounded-lg p-4">
            <p className="text-sm font-semibold text-[#12304A] mb-2">{generated.length} new code(s) — not saved yet</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 font-mono tracking-widest text-sm text-[#12304A] mb-3 max-h-56 overflow-y-auto">
              {generated.map((c, i) => <span key={c}>{String(i + 1).padStart(2, '0')} {c}</span>)}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={copyGenerated}><Copy className="w-4 h-4" /> Copy list</Button>
              <Button size="sm" variant="outline" onClick={() => saveFile('new-invitation-codes.txt', batchText(generated), 'text/plain')}>
                <Download className="w-4 h-4" /> Download list
              </Button>
              <Button size="sm" variant="primary" loading={saving} onClick={() => saveCodes(generated)}>
                Save {generated.length} codes &amp; open {generated.length} slots
              </Button>
              <Button size="sm" variant="ghost" disabled={saving} onClick={() => setGenerated(null)}>Discard</Button>
            </div>
            <p className="text-xs text-[#5A6472] mt-2">
              Copy or download the list first. After saving you can still see every code below under "Show codes".
            </p>
          </div>
        )}

        <div className="mt-5 pt-4 border-t border-[#DDE3E7]">
          <p className="text-xs font-medium text-[#12304A] mb-1">Or paste codes you already have</p>
          <textarea
            value={pasteText}
            onChange={e => setPasteText(e.target.value)}
            rows={4}
            placeholder={'One per line, six capital letters each\n01  ABCDEF\n02  GHJKMN'}
            className="w-full border border-[#DDE3E7] rounded px-3 py-2 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-[#2E7D32]"
          />
          <p className="text-xs text-[#5A6472] mt-1">{pasted.length} valid unique code(s) found.</p>
          <div className="mt-2">
            <Button variant="outline" size="sm" loading={saving} disabled={pasted.length === 0} onClick={() => saveCodes(pasted)}>
              Save pasted codes &amp; open slots
            </Button>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap gap-2 mb-4">
        <Button variant="outline" size="sm" onClick={() => setShowCodes(s => !s)}>
          {showCodes ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />} {showCodes ? 'Hide codes' : 'Show codes'}
        </Button>
        <Button variant="primary" size="sm" onClick={exportRegistrations}>
          <Download className="w-4 h-4" /> Export registrations (with gender)
        </Button>
        <Button variant="outline" size="sm" onClick={exportCodes} disabled={rows.length === 0}>
          <Download className="w-4 h-4" /> Export code status
        </Button>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-[#F9FBF9]">
            <tr>
              {['#', 'Code', 'Status', 'Added', 'Used at', 'Registered user', 'Gender'].map(h => (
                <th key={h} className="text-left px-3 py-2.5 text-xs font-semibold text-[#5A6472] whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DDE3E7]">
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-8 text-[#5A6472] text-sm">No codes saved yet.</td></tr>
            ) : rows.map((r, i) => (
              <tr key={r.hash}>
                <td className="px-3 py-2 text-xs text-[#5A6472]">{i + 1}</td>
                <td className="px-3 py-2 font-mono tracking-widest text-[#12304A]">{showCodes ? r.code : '••••••'}</td>
                <td className="px-3 py-2"><Badge variant={r.used ? 'gold' : 'green'}>{r.used ? 'USED' : 'UNUSED'}</Badge></td>
                <td className="px-3 py-2 text-xs text-[#5A6472] whitespace-nowrap">{fmtDay(r.addedAt)}</td>
                <td className="px-3 py-2 text-xs text-[#5A6472] whitespace-nowrap">{fmt(r.usedAt)}</td>
                <td className="px-3 py-2 text-xs">
                  {r.user ? (<><p className="font-medium text-[#12304A]">{r.user.fullName}</p><p className="text-[#5A6472]">{r.user.email}</p></>) : '—'}
                </td>
                <td className="px-3 py-2 text-xs">{r.user?.gender ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </main>
  )
}
