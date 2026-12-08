import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioLines,
  BookOpen,
  Captions,
  Check,
  Download,
  FileText,
  FileUp,
  Film,
  LoaderCircle,
  Pause,
  Package,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  UploadCloud,
  Volume2,
  X,
} from 'lucide-react'
import { api, audioUrl, packageUrl, subtitleUrl } from './api'

const FALLBACK_CATALOG = {
  voices: [
    { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', language: 'zh-CN', gender: 'Female', tone: '自然 / 故事' },
    { id: 'zh-CN-YunxiNeural', name: '云希', language: 'zh-CN', gender: 'Male', tone: '故事 / 温暖' },
    { id: 'en-US-JennyNeural', name: 'Jenny', language: 'en-US', gender: 'Female', tone: 'Natural / Cheerful' },
    { id: 'en-US-AvaNeural', name: 'Ava', language: 'en-US', gender: 'Female', tone: 'Clear / Warm' },
    { id: 'en-US-EmmaNeural', name: 'Emma', language: 'en-US', gender: 'Female', tone: 'Gentle / Story' },
    { id: 'en-US-GuyNeural', name: 'Guy', language: 'en-US', gender: 'Male', tone: 'Natural / Serious' },
  ],
  emotions: [
    { id: 'natural', name: '自然', description: '均衡清晰' },
    { id: 'warm', name: '温暖', description: '亲切柔和' },
    { id: 'cheerful', name: '欢快', description: '轻盈明亮' },
    { id: 'excited', name: '激昂', description: '有力振奋' },
    { id: 'gentle', name: '温柔', description: '细腻舒缓' },
    { id: 'calm', name: '平静', description: '沉稳松弛' },
    { id: 'story', name: '故事', description: '起伏从容' },
    { id: 'serious', name: '严肃', description: '克制坚定' },
    { id: 'sad', name: '悲伤', description: '低缓内敛' },
  ],
}

const LANGUAGES = [
  { id: 'zh-CN', label: '中文' },
  { id: 'zh-TW', label: '繁中' },
  { id: 'en-US', label: 'English US' },
  { id: 'en-GB', label: 'English UK' },
]

const QUALITY = [
  { id: 'standard', label: '标准', detail: '128 kbps' },
  { id: 'high', label: '高清', detail: '192 kbps' },
  { id: 'ultra', label: '超清', detail: '320 kbps' },
]

const WAVE_BARS = [32, 52, 38, 76, 58, 90, 46, 66, 84, 54, 74, 42, 88, 64, 36, 70, 50, 82, 44, 62, 92, 56, 78, 40, 68, 48, 86, 60, 34, 72, 52, 80, 46, 64, 90, 54, 74, 38, 84, 58, 44, 70, 50, 88, 62, 36, 76, 48]

const EXAMPLE_TEXT = 'Learning a language is not about memorizing every word at once. It is about noticing small patterns, listening with patience, and returning to the same ideas until they begin to feel familiar.'

function formatTime(value) {
  if (!Number.isFinite(value)) return '0:00'
  const minutes = Math.floor(value / 60)
  const seconds = Math.floor(value % 60).toString().padStart(2, '0')
  return `${minutes}:${seconds}`
}

function formatSpeed(value) {
  return Number(value.toFixed(2)).toString()
}

function getError(error) {
  return error instanceof Error ? error.message : '操作失败，请稍后重试'
}

const BREATH_CONNECTORS = new Set(['and', 'but', 'or', 'so', 'because', 'although', 'though', 'while', 'whereas', 'however', 'therefore', 'instead', 'unless', 'until', 'yet'])
const BREATH_PREPOSITIONS = new Set(['about', 'above', 'across', 'after', 'against', 'along', 'among', 'around', 'at', 'before', 'behind', 'below', 'beneath', 'beside', 'between', 'beyond', 'by', 'during', 'except', 'for', 'from', 'in', 'inside', 'into', 'near', 'of', 'on', 'over', 'through', 'to', 'toward', 'under', 'until', 'with', 'within', 'without'])

function splitBreathPhrases(value) {
  const tokens = value
    .replace(/([，,、：:；;])\s*/g, '$1 __VOXORA_SHORT__ ')
    .replace(/([。.!?！？])\s*/g, '$1 __VOXORA_LONG__ ')
    .trim()
    .split(/\s+/)
  const phrases = []
  let current = []
  let wordsSinceBreath = 0

  const flush = (pause) => {
    if (!current.length) return
    const text = current.join(' ').replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1')
    phrases.push({ text, pause })
    current = []
    wordsSinceBreath = 0
  }

  tokens.forEach((token, index) => {
    if (token === '__VOXORA_SHORT__' || token === '__VOXORA_LONG__') {
      flush(token === '__VOXORA_LONG__' ? 420 : 220)
      return
    }
    const word = token.match(/[A-Za-z]+(?:'[A-Za-z]+)?/)?.[0]?.toLowerCase() || ''
    const followingWord = tokens[index + 1]?.match(/[A-Za-z]+(?:'[A-Za-z]+)?/)?.[0]?.toLowerCase() || ''
    const isTightJoin = ['and', 'or'].includes(word) && ['more', 'less', 'also'].includes(followingWord)
    const needsBreath = (BREATH_CONNECTORS.has(word) && !isTightJoin && wordsSinceBreath >= 8)
      || (BREATH_PREPOSITIONS.has(word) && wordsSinceBreath >= 8)
      || wordsSinceBreath >= 11
    if (needsBreath) flush(340)
    current.push(token)
    if (word) wordsSinceBreath += 1
  })
  flush(0)
  return phrases
}

function subtitleSeconds(value) {
  const match = value.match(/(\d+):(\d+):(\d+)[,.](\d+)/)
  if (!match) return 0
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(`0.${match[4]}`)
}

function buildPlaybackTimeline(srt, sourceText) {
  const sourceLower = sourceText.toLocaleLowerCase()
  let cursor = 0
  return srt
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r?\n\r?\n/)
    .map((block) => {
      const lines = block.split(/\r?\n/).map((line) => line.trim())
      const timeIndex = lines.findIndex((line) => line.includes('-->'))
      if (timeIndex < 0 || !lines[timeIndex + 1]) return null
      const [startValue, endValue] = lines[timeIndex].split('-->').map((item) => item.trim())
      const cueText = lines[timeIndex + 1]
      const needle = cueText.toLocaleLowerCase()
      let rangeStart = sourceLower.indexOf(needle, cursor)
      let rangeEnd = rangeStart >= 0 ? rangeStart + needle.length : -1

      if (rangeStart < 0) {
        const tokens = needle.match(/[a-z]+(?:'[a-z]+)?|[\u3400-\u9fff]+/g) || []
        if (tokens.length) {
          rangeStart = sourceLower.indexOf(tokens[0], cursor)
          if (rangeStart >= 0) {
            const lastStart = sourceLower.indexOf(tokens.at(-1), rangeStart + (tokens.length > 1 ? tokens[0].length : 0))
            rangeEnd = lastStart >= 0 ? lastStart + tokens.at(-1).length : rangeStart + tokens[0].length
          }
        }
      }
      if (rangeStart < 0 || rangeEnd <= rangeStart) return null
      cursor = rangeEnd
      return {
        start: subtitleSeconds(startValue),
        end: subtitleSeconds(endValue),
        text: cueText,
        rangeStart,
        rangeEnd,
      }
    })
    .filter(Boolean)
}

function getSelectionAnchor(textarea, position) {
  const style = window.getComputedStyle(textarea)
  const mirror = document.createElement('div')
  const properties = [
    'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'lineHeight', 'textAlign',
    'textTransform', 'textIndent', 'letterSpacing', 'wordSpacing', 'tabSize',
  ]
  properties.forEach((property) => { mirror.style[property] = style[property] })
  Object.assign(mirror.style, {
    position: 'fixed',
    left: '-9999px',
    top: '0',
    visibility: 'hidden',
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  })
  mirror.textContent = textarea.value.slice(0, position)
  const marker = document.createElement('span')
  marker.textContent = '\u200b'
  mirror.appendChild(marker)
  document.body.appendChild(mirror)
  const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5
  const point = {
    left: marker.offsetLeft - textarea.scrollLeft,
    top: marker.offsetTop - textarea.scrollTop + lineHeight + 6,
  }
  mirror.remove()
  return point
}

function Toast({ message, onClose }) {
  useEffect(() => {
    if (!message) return undefined
    const timer = window.setTimeout(onClose, 3600)
    return () => window.clearTimeout(timer)
  }, [message, onClose])
  if (!message) return null
  return (
    <div className="toast" role="status">
      <span>{message}</span>
      <button className="icon-button" onClick={onClose} title="关闭提示" aria-label="关闭提示"><X size={16} /></button>
    </div>
  )
}

function VocabularyModal({ entry, onClose, onSave, onLookup }) {
  const [draft, setDraft] = useState(entry)
  const [lookingUp, setLookingUp] = useState(false)

  useEffect(() => setDraft(entry), [entry])
  if (!entry) return null

  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }))
  const lookup = async () => {
    if (!draft.word.trim()) return
    setLookingUp(true)
    try {
      const result = await onLookup(draft.word)
      setDraft((current) => ({
        ...current,
        word: result.word || current.word,
        phonetic: result.phonetic || current.phonetic,
        meaning: [result.translation, result.meaning].filter(Boolean).join('\n\n') || current.meaning,
        example: result.example || current.example,
      }))
    } catch {
      // The parent already surfaces lookup failures; manual editing remains available.
    } finally {
      setLookingUp(false)
    }
  }

  useEffect(() => {
    if (!entry.id && entry.word.trim()) lookup()
    // Auto-lookup runs only when a new modal instance opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const submit = (event) => {
    event.preventDefault()
    if (draft.word.trim() && draft.meaning.trim()) onSave(draft)
  }

  return (
    <div className="modal-backdrop" onMouseDown={onClose} role="presentation">
      <form className="word-modal" onSubmit={submit} onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <div><span className="eyebrow">Vocabulary</span><h2>{entry.id ? '编辑单词' : '新增单词'}</h2></div>
          <button type="button" className="icon-button" onClick={onClose} title="关闭" aria-label="关闭"><X size={17} /></button>
        </div>
        <div className="word-fields first-row">
          <label><span>单词或短语</span><input autoFocus value={draft.word} onChange={(event) => update('word', event.target.value)} placeholder="e.g. familiar" /></label>
          <label><span>音标</span><input value={draft.phonetic} onChange={(event) => update('phonetic', event.target.value)} placeholder="/fəˈmɪliə(r)/" /></label>
        </div>
        <label className="field-block"><span>中文翻译与解释</span><textarea value={draft.meaning} onChange={(event) => update('meaning', event.target.value)} placeholder="自动翻译，也可以手动修改" /></label>
        <label className="field-block"><span>例句</span><textarea value={draft.example} onChange={(event) => update('example', event.target.value)} placeholder="Example sentence" /></label>
        <div className="modal-actions">
          <button type="button" className="lookup-button" onClick={lookup} disabled={!draft.word.trim() || lookingUp}>
            {lookingUp ? <LoaderCircle className="spin" size={15} /> : <Search size={15} />}
            {lookingUp ? '查询中' : '自动查询'}
          </button>
          <div><button type="button" className="secondary-button" onClick={onClose}>取消</button><button className="save-word" disabled={!draft.word.trim() || !draft.meaning.trim()}>保存单词</button></div>
        </div>
      </form>
    </div>
  )
}

function AudioPlayer({ result, title, onTimeChange, onPlayingChange }) {
  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [showVideo, setShowVideo] = useState(false)
  const src = result ? audioUrl(result.id) : ''

  useEffect(() => {
    setPlaying(false)
    setCurrent(0)
    setDuration(0)
    setShowVideo(false)
    onTimeChange?.(0)
    onPlayingChange?.(false)
    // Callbacks intentionally reset only when a new media source is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  const toggle = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (audio.paused) await audio.play()
    else audio.pause()
  }

  const seek = (event) => {
    const value = Number(event.target.value)
    if (audioRef.current) audioRef.current.currentTime = value
    setCurrent(value)
    onTimeChange?.(value)
  }

  if (!result) {
    return (
      <div className="player player-empty">
        <div className="empty-cover"><AudioLines size={28} /></div>
        <div>
          <strong>音频将在这里出现</strong>
          <span>完成一次转换后即可试听与下载</span>
        </div>
      </div>
    )
  }

  const MediaElement = result.format === 'mp4' ? 'video' : 'audio'

  return (
    <>
    <div className="player">
      <MediaElement
        ref={audioRef}
        src={src}
        className="dock-media"
        preload="metadata"
        onPlay={(event) => { setPlaying(true); onPlayingChange?.(true); onTimeChange?.(event.currentTarget.currentTime) }}
        onPause={() => { setPlaying(false); onPlayingChange?.(false) }}
        onEnded={(event) => { setPlaying(false); onPlayingChange?.(false); onTimeChange?.(event.currentTarget.duration) }}
        onTimeUpdate={(event) => { setCurrent(event.currentTarget.currentTime); onTimeChange?.(event.currentTarget.currentTime) }}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
      />
      <button className="play-button" onClick={toggle} title={playing ? '暂停' : '播放'} aria-label={playing ? '暂停' : '播放'}>
        {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
      </button>
      <div className="track-area">
        <div className="track-meta">
          <div><strong>{title || result.title}</strong><span>{result.format.toUpperCase()} · {formatTime(result.durationSeconds)}</span></div>
          <span className="timecode">{formatTime(current)} / {formatTime(duration || result.durationSeconds)}</span>
        </div>
        <div className={`waveform ${playing ? 'is-playing' : ''}`} aria-hidden="true">
          {WAVE_BARS.map((height, index) => (
            <i key={index} style={{ height: `${height}%`, animationDelay: `${(index % 12) * -0.08}s` }} />
          ))}
          <div className="wave-progress" style={{ width: `${duration ? (current / duration) * 100 : 0}%` }} />
        </div>
        <input className="seek" type="range" min="0" max={duration || result.durationSeconds || 1} step="0.1" value={current} onChange={seek} aria-label="播放进度" />
      </div>
      <div className="download-actions">
        <a className="download-button" href={packageUrl(result.id)} download title="下载媒体与双语字幕整包">
          <Package size={18} />
          <span>媒体 + 字幕</span>
        </a>
        <a className="dock-icon-link audio-only" href={src} download title={`仅下载 ${result.format.toUpperCase()}`} aria-label={`仅下载 ${result.format.toUpperCase()}`}><Download size={17} /></a>
        <a className="dock-icon-link subtitle-only" href={subtitleUrl(result.id)} download title="下载 SRT 双语字幕" aria-label="下载 SRT 双语字幕"><Captions size={17} /></a>
        {result.format === 'mp4' && <button className="dock-icon-link" onClick={() => { audioRef.current?.pause(); setShowVideo(true) }} title="预览视频" aria-label="预览视频"><Film size={17} /></button>}
      </div>
    </div>
    {showVideo && (
      <div className="modal-backdrop" onMouseDown={() => setShowVideo(false)} role="presentation">
        <div className="video-preview-modal" onMouseDown={(event) => event.stopPropagation()}>
          <div className="video-preview-heading"><div><span className="eyebrow">Preview</span><strong>{title || result.title}</strong></div><button className="icon-button" onClick={() => setShowVideo(false)} title="关闭预览" aria-label="关闭预览"><X size={17} /></button></div>
          <video src={src} controls autoPlay><track kind="captions" src={subtitleUrl(result.id, 'vtt')} srcLang="zh-en" label="中英双语" default /></video>
        </div>
      </div>
    )}
    </>
  )
}

export default function App() {
  const fileInputRef = useRef(null)
  const pollRef = useRef(null)
  const previewAudioRef = useRef(null)
  const previewTokenRef = useRef(0)
  const quickSpeechTokenRef = useRef(0)
  const playbackReaderRef = useRef(null)
  const playbackMarkRef = useRef(null)
  const playbackCuesRef = useRef([])
  const playbackTimeRef = useRef(0)
  const [catalog, setCatalog] = useState(FALLBACK_CATALOG)
  const [apiOnline, setApiOnline] = useState(true)
  const [title, setTitle] = useState('Small Steps in Learning')
  const [text, setText] = useState(EXAMPLE_TEXT)
  const [documentName, setDocumentName] = useState('')
  const [language, setLanguage] = useState('en-US')
  const [voice, setVoice] = useState('en-US-JennyNeural')
  const [emotion, setEmotion] = useState('warm')
  const [speed, setSpeed] = useState(0.8)
  const [format, setFormat] = useState('mp3')
  const [quality, setQuality] = useState('high')
  const [subtitleMode, setSubtitleMode] = useState('sentence')
  const [dragging, setDragging] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [previewState, setPreviewState] = useState('idle')
  const [quickSpeaking, setQuickSpeaking] = useState(false)
  const [dockPlaying, setDockPlaying] = useState(false)
  const [playbackRange, setPlaybackRange] = useState(null)
  const [job, setJob] = useState(null)
  const [result, setResult] = useState(null)
  const [toast, setToast] = useState('')
  const [editorView, setEditorView] = useState('document')
  const [selectedText, setSelectedText] = useState('')
  const [selectionPosition, setSelectionPosition] = useState({ left: 12, top: 12 })
  const [selectionTranslation, setSelectionTranslation] = useState('')
  const [selectionTranslating, setSelectionTranslating] = useState(false)
  const [selectionSpeed, setSelectionSpeed] = useState(0.75)
  const [wordDraft, setWordDraft] = useState(null)
  const [vocabulary, setVocabulary] = useState(() => {
    try {
      return JSON.parse(window.localStorage.getItem('voxora-vocabulary') || '[]')
    } catch {
      return []
    }
  })

  useEffect(() => {
    api.getCatalog()
      .then((data) => { setCatalog(data); setApiOnline(true) })
      .catch(() => { setApiOnline(false); setToast('语音服务暂不可用，已加载默认音色') })
    return () => {
      if (pollRef.current) window.clearTimeout(pollRef.current)
      previewTokenRef.current += 1
      quickSpeechTokenRef.current += 1
      previewAudioRef.current?.pause()
      window.speechSynthesis?.cancel()
    }
  }, [])

  useEffect(() => {
    window.localStorage.setItem('voxora-vocabulary', JSON.stringify(vocabulary))
  }, [vocabulary])

  useEffect(() => {
    if (!dockPlaying || !playbackRange || !playbackReaderRef.current || !playbackMarkRef.current) return
    const reader = playbackReaderRef.current
    const mark = playbackMarkRef.current
    reader.scrollTo({ top: Math.max(0, mark.offsetTop - reader.clientHeight * 0.38), behavior: 'smooth' })
  }, [dockPlaying, playbackRange])

  useEffect(() => {
    setSelectionTranslation('')
    if (!selectedText) {
      setSelectionTranslating(false)
      return undefined
    }
    let active = true
    const timer = window.setTimeout(async () => {
      setSelectionTranslating(true)
      try {
        const result = await api.translate(selectedText)
        if (active) setSelectionTranslation(result.translation)
      } catch {
        if (active) setSelectionTranslation('翻译暂不可用')
      } finally {
        if (active) setSelectionTranslating(false)
      }
    }, 420)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [selectedText])

  const voices = useMemo(
    () => catalog.voices.filter((item) => item.language === language),
    [catalog.voices, language],
  )

  useEffect(() => {
    if (!voices.some((item) => item.id === voice) && voices.length) setVoice(voices[0].id)
  }, [language, voice, voices])

  const syncDocumentToPlayback = (time) => {
    playbackTimeRef.current = time
    const cues = playbackCuesRef.current
    if (!cues.length) return
    let low = 0
    let high = cues.length - 1
    let active = time < cues[0].start ? 0 : -1
    while (low <= high) {
      const middle = Math.floor((low + high) / 2)
      if (cues[middle].start <= time) {
        active = middle
        low = middle + 1
      } else {
        high = middle - 1
      }
    }
    if (active < 0) return
    const cue = cues[active]
    setPlaybackRange((current) => (
      current?.rangeStart === cue.rangeStart && current?.rangeEnd === cue.rangeEnd ? current : cue
    ))
  }

  const handleDockPlaying = (isPlaying) => {
    setDockPlaying(isPlaying)
    if (isPlaying) {
      setEditorView('document')
      setSelectedText('')
      syncDocumentToPlayback(playbackTimeRef.current)
    }
  }

  const loadPlaybackTimeline = async (jobId, sourceText) => {
    try {
      const srt = await api.getSubtitles(jobId)
      playbackCuesRef.current = buildPlaybackTimeline(srt, sourceText)
      syncDocumentToPlayback(playbackTimeRef.current)
    } catch {
      playbackCuesRef.current = []
      setPlaybackRange(null)
    }
  }

  const processFile = async (file) => {
    if (!file) return
    setExtracting(true)
    try {
      const data = await api.extractDocument(file)
      setText(data.text)
      setTitle(data.title)
      setDocumentName(data.filename)
      setToast(`已提取 ${data.characters.toLocaleString()} 个字符`)
    } catch (error) {
      setToast(getError(error))
    } finally {
      setExtracting(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const onDrop = (event) => {
    event.preventDefault()
    setDragging(false)
    processFile(event.dataTransfer.files?.[0])
  }

  const pollJob = async (jobId, sourceText) => {
    try {
      const next = await api.getJob(jobId)
      setJob(next)
      if (next.status === 'completed') {
        setResult(next)
        setToast('语音转换完成')
        await loadPlaybackTimeline(next.id, sourceText)
        return
      }
      if (next.status === 'failed' || next.status === 'cancelled') {
        setToast(next.error || next.message)
        return
      }
      pollRef.current = window.setTimeout(() => pollJob(jobId, sourceText), 850)
    } catch (error) {
      setToast(getError(error))
    }
  }

  const createSpeech = async () => {
    if (!text.trim()) {
      setToast('请输入或上传需要朗读的文字')
      return
    }
    try {
      setResult(null)
      setDockPlaying(false)
      setPlaybackRange(null)
      playbackCuesRef.current = []
      playbackTimeRef.current = 0
      const created = await api.createTts({ text, title, language, voice, emotion, speed, format, quality, subtitleMode })
      setJob(created)
      pollJob(created.id, text)
    } catch (error) {
      setToast(getError(error))
    }
  }

  const previewVoice = async (customText = '') => {
    if (previewState !== 'idle') {
      previewTokenRef.current += 1
      previewAudioRef.current?.pause()
      setPreviewState('idle')
      if (!customText) return
    }

    const token = previewTokenRef.current + 1
    previewTokenRef.current = token
    setPreviewState('loading')
    const sample = customText || (language.startsWith('zh')
      ? '愿每一个字，都被温柔地听见。'
      : 'Let every word be heard with warmth and clarity.')
    const sampleIsChinese = /[\u3400-\u9fff]/.test(sample)
    const effectiveLanguage = sampleIsChinese
      ? (language.startsWith('zh') ? language : 'zh-CN')
      : (language.startsWith('en') ? language : 'en-US')
    const effectiveVoice = effectiveLanguage === language
      ? voice
      : catalog.voices.find((item) => item.language === effectiveLanguage)?.id
        || (sampleIsChinese ? 'zh-CN-XiaoxiaoNeural' : 'en-US-JennyNeural')
    try {
      const created = await api.createTts({
        text: sample,
        title: '音色试听',
        language: effectiveLanguage,
        voice: effectiveVoice,
        emotion,
        speed,
        format: 'mp3',
        quality: 'standard',
        subtitleMode: 'sentence',
      })
      let previewJob = created
      for (let attempt = 0; attempt < 50; attempt += 1) {
        if (previewTokenRef.current !== token) return
        previewJob = await api.getJob(created.id)
        if (previewJob.status === 'completed') break
        if (previewJob.status === 'failed' || previewJob.status === 'cancelled') {
          throw new Error(previewJob.error || previewJob.message)
        }
        await new Promise((resolve) => window.setTimeout(resolve, 400))
      }
      if (previewJob.status !== 'completed') throw new Error('试听生成超时，请重试')
      if (previewTokenRef.current !== token) return

      const audio = new Audio(audioUrl(created.id))
      previewAudioRef.current = audio
      audio.onended = () => {
        if (previewTokenRef.current === token) setPreviewState('idle')
      }
      audio.onerror = () => {
        if (previewTokenRef.current === token) setPreviewState('idle')
      }
      setPreviewState('playing')
      await audio.play()
    } catch (error) {
      if (previewTokenRef.current === token) {
        setPreviewState('idle')
        setToast(getError(error))
      }
    }
  }

  const stopQuickSpeech = () => {
    quickSpeechTokenRef.current += 1
    window.speechSynthesis?.cancel()
    setQuickSpeaking(false)
  }

  const quickSpeak = (value, rateOverride = speed) => {
    const cleanText = value.trim()
    if (!cleanText || !window.speechSynthesis) return
    const token = quickSpeechTokenRef.current + 1
    quickSpeechTokenRef.current = token
    window.speechSynthesis.cancel()
    const phrases = splitBreathPhrases(cleanText)
    const isChinese = /[\u3400-\u9fff]/.test(cleanText)
    const pitches = { warm: 1.06, cheerful: 1.12, excited: 1.2, gentle: 1.05, calm: 0.92, serious: 0.88, sad: 0.82 }
    const browserVoices = window.speechSynthesis.getVoices()
    const locale = isChinese ? 'zh' : 'en'
    const femaleHints = isChinese
      ? ['huihui', 'yaoyao', 'xiaoxiao', 'female']
      : ['ava', 'jenny', 'aria', 'zira', 'sonia', 'libby', 'samantha', 'female']
    const localeVoices = browserVoices.filter((item) => item.lang.toLowerCase().startsWith(locale))
    const selectedVoice = localeVoices.find((item) => femaleHints.some((hint) => item.name.toLowerCase().includes(hint))) || localeVoices[0] || null

    const speakPhrase = (index) => {
      if (quickSpeechTokenRef.current !== token) return
      if (index >= phrases.length) {
        setQuickSpeaking(false)
        return
      }
      const phrase = phrases[index]
      const utterance = new SpeechSynthesisUtterance(phrase.text)
      utterance.lang = isChinese ? 'zh-CN' : 'en-US'
      utterance.rate = rateOverride
      utterance.pitch = pitches[emotion] || 1
      utterance.voice = selectedVoice
      utterance.onend = () => window.setTimeout(() => speakPhrase(index + 1), phrase.pause)
      utterance.onerror = () => {
        if (quickSpeechTokenRef.current === token) setQuickSpeaking(false)
      }
      window.speechSynthesis.speak(utterance)
    }
    setQuickSpeaking(true)
    window.setTimeout(() => speakPhrase(0), 0)
  }

  const changeSelectionSpeed = (event) => {
    const nextSpeed = Number(event.target.value)
    setSelectionSpeed(nextSpeed)
    if (quickSpeaking && selectedText) quickSpeak(selectedText, nextSpeed)
  }

  const handleSelection = (event) => {
    const target = event.currentTarget
    const value = target.value.slice(target.selectionStart, target.selectionEnd).trim()
    setSelectedText(value.length <= 500 ? value : '')
    if (value && value.length <= 500) {
      setSelectionSpeed(/[\u3400-\u9fff]/.test(value) ? 1 : 0.75)
      const point = getSelectionAnchor(target, target.selectionEnd)
      const toolbarWidth = window.innerWidth <= 680 ? 270 : 450
      const toolbarHeight = window.innerWidth <= 680 ? 148 : 126
      setSelectionPosition({
        left: Math.max(8, Math.min(point.left, target.clientWidth - toolbarWidth - 8)),
        top: Math.max(8, Math.min(point.top, target.clientHeight - toolbarHeight)),
      })
    }
  }

  const openWordEditor = (entry = null) => {
    const selected = selectedText.replace(/^[\s.,!?;:，。！？；：“”'"()]+|[\s.,!?;:，。！？；：“”'"()]+$/g, '').trim()
    setWordDraft(entry || {
      id: null,
      word: selected,
      phonetic: '',
      meaning: '',
      example: selected && text.includes(selected) ? text.split(/(?<=[.!?])\s+/).find((sentence) => sentence.includes(selected)) || '' : '',
    })
  }

  const saveWord = (entry) => {
    const normalized = {
      ...entry,
      id: entry.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      word: entry.word.trim(),
      phonetic: entry.phonetic.trim(),
      meaning: entry.meaning.trim(),
      example: entry.example.trim(),
      updatedAt: Date.now(),
    }
    setVocabulary((items) => {
      const exists = items.some((item) => item.id === normalized.id)
      return exists ? items.map((item) => item.id === normalized.id ? normalized : item) : [normalized, ...items]
    })
    setWordDraft(null)
    setSelectedText('')
    setToast('已保存到单词本')
  }

  const lookupWord = async (word) => {
    try {
      if (/[\u3400-\u9fff]/.test(word)) {
        const result = await api.translate(word)
        return { word, phonetic: '', translation: result.translation, meaning: '', example: '' }
      }
      return await api.lookupWord(word)
    } catch (error) {
      setToast(getError(error))
      throw error
    }
  }

  const changeLanguage = (nextLanguage) => {
    setLanguage(nextLanguage)
    setSpeed(nextLanguage.startsWith('en') ? 0.8 : 1)
  }

  const readVocabulary = () => {
    if (quickSpeaking) {
      stopQuickSpeech()
      return
    }
    if (!vocabulary.length) return
    const script = vocabulary
      .map((entry) => `${entry.word}. ${entry.word}. ${entry.example || ''}`)
      .join('\n\n')
      .slice(0, 1000000)
    quickSpeak(script, 0.75)
  }

  const cancelJob = async () => {
    if (!job) return
    if (pollRef.current) window.clearTimeout(pollRef.current)
    try {
      await api.cancelJob(job.id)
      setJob((currentJob) => ({ ...currentJob, status: 'cancelled', message: '任务已取消' }))
    } catch (error) {
      setToast(getError(error))
    }
  }

  const isRunning = job && ['queued', 'processing'].includes(job.status)

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><AudioLines size={22} /></span>
          <span><strong>声流</strong><small>VOXORA</small></span>
        </div>
        <div className="topbar-title">文档朗读工作台</div>
        <div className={`service-status ${apiOnline ? '' : 'offline'}`}><i /> {apiOnline ? '神经语音在线' : '服务未连接'}</div>
      </header>

      <main className="workspace">
        <section className="editor-pane" aria-label="文稿编辑">
          <div className="pane-heading">
            <div className="pane-title-group">
              <div className="pane-tabs" role="tablist">
                <button className={editorView === 'document' ? 'active' : ''} onClick={() => setEditorView('document')}><FileText size={14} />文稿</button>
                <button className={editorView === 'vocabulary' ? 'active' : ''} onClick={() => setEditorView('vocabulary')}><BookOpen size={14} />单词本 <span>{vocabulary.length}</span></button>
              </div>
              {editorView === 'document'
                ? <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} aria-label="文稿标题" />
                : <strong className="pane-view-title">My Vocabulary</strong>}
            </div>
            <div className="editor-actions">
              {editorView === 'document' ? (
                <>
                  {documentName && <span className="file-pill"><FileText size={14} />{documentName}<button onClick={() => setDocumentName('')} title="移除文件标记" aria-label="移除文件标记"><X size={13} /></button></span>}
                  <button className="text-button" onClick={() => fileInputRef.current?.click()}><FileUp size={16} />导入文档</button>
                  <button className="icon-button" onClick={() => { setText(''); setDocumentName(''); setSelectedText('') }} title="清空文稿" aria-label="清空文稿"><Trash2 size={17} /></button>
                </>
              ) : (
                <>
                  <button className="text-button" onClick={readVocabulary} disabled={!vocabulary.length}>
                    {quickSpeaking ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
                    {quickSpeaking ? '停止朗读' : '自动朗读'}
                  </button>
                  <button className="text-button" onClick={() => openWordEditor()}><Plus size={16} />新增单词</button>
                </>
              )}
            </div>
          </div>

          {editorView === 'document' ? (
            <>
              <div
                className={`editor ${dragging ? 'is-dragging' : ''} ${dockPlaying && playbackRange ? 'playback-following' : ''}`}
                onDragEnter={(event) => { event.preventDefault(); setDragging(true) }}
                onDragOver={(event) => event.preventDefault()}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
                onDrop={onDrop}
              >
                <textarea
                  value={text}
                  onChange={(event) => { setText(event.target.value.slice(0, 1000000)); setSelectedText('') }}
                  onSelect={handleSelection}
                  onScroll={handleSelection}
                  placeholder="在这里输入文字，或导入一份文档…"
                  aria-label="朗读文字"
                />
                {dockPlaying && playbackRange && (
                  <div className="playback-reader" ref={playbackReaderRef} aria-label={`正在朗读：${playbackRange.text}`}>
                    <span>{text.slice(0, playbackRange.rangeStart)}</span>
                    <mark ref={playbackMarkRef}>{text.slice(playbackRange.rangeStart, playbackRange.rangeEnd)}</mark>
                    <span>{text.slice(playbackRange.rangeEnd)}</span>
                  </div>
                )}
                {selectedText && !dockPlaying && !dragging && !extracting && (
                  <div className="selection-toolbar" style={{ left: selectionPosition.left, top: selectionPosition.top }}>
                    <span className="selection-copy">
                      <small>{selectedText}</small>
                      <strong>{selectionTranslating ? '正在翻译…' : selectionTranslation || '等待翻译'}</strong>
                    </span>
                    <select className="selection-speed" value={selectionSpeed} onChange={changeSelectionSpeed} aria-label="选中朗读速度">
                      {[0.5, 0.75, 0.8, 0.85, 1, 1.25, 1.5, 2].map((value) => <option key={value} value={value}>{value}×</option>)}
                    </select>
                    <button onMouseDown={(event) => event.preventDefault()} onClick={() => quickSpeaking ? stopQuickSpeech() : quickSpeak(selectedText, selectionSpeed)}>
                      {quickSpeaking ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}{quickSpeaking ? '停止' : '朗读选中'}
                    </button>
                    <button onMouseDown={(event) => event.preventDefault()} onClick={() => openWordEditor()}><Plus size={13} />加入单词本</button>
                  </div>
                )}
                {dragging && <div className="drop-overlay"><UploadCloud size={28} /><strong>释放以读取文档</strong></div>}
                {extracting && <div className="drop-overlay"><LoaderCircle className="spin" size={28} /><strong>正在识别文字</strong></div>}
              </div>
              <div className="editor-footer">
                <span>{text.length.toLocaleString()} / 1,000,000 字符</span>
                <span>DOCX · TXT · MD · PDF · HTML · RTF · EPUB</span>
              </div>
            </>
          ) : (
            <>
              <div className="wordbook">
                {vocabulary.length ? (
                  <div className="word-list">
                    {vocabulary.map((entry) => (
                      <article className="word-card" key={entry.id}>
                        <div className="word-card-main">
                          <div className="word-title"><strong>{entry.word}</strong>{entry.phonetic && <span>{entry.phonetic}</span>}</div>
                          <p>{entry.meaning}</p>
                          {entry.example && <blockquote>{entry.example}</blockquote>}
                        </div>
                        <div className="word-actions">
                          <button onClick={() => quickSpeaking ? stopQuickSpeech() : quickSpeak(entry.word, /[\u3400-\u9fff]/.test(entry.word) ? 1 : 0.75)} title="朗读单词" aria-label={`朗读 ${entry.word}`}>{quickSpeaking ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>
                          <button onClick={() => openWordEditor(entry)} title="编辑单词" aria-label={`编辑 ${entry.word}`}><Pencil size={15} /></button>
                          <button onClick={() => setVocabulary((items) => items.filter((item) => item.id !== entry.id))} title="删除单词" aria-label={`删除 ${entry.word}`}><Trash2 size={15} /></button>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="wordbook-empty"><BookOpen size={30} /><strong>单词本还是空的</strong><span>从文稿中选中单词，或手动新增</span><button onClick={() => openWordEditor()}><Plus size={15} />新增单词</button></div>
                )}
              </div>
              <div className="editor-footer"><span>{vocabulary.length} 个单词与短语</span><span>保存在当前浏览器</span></div>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept=".docx,.txt,.md,.markdown,.pdf,.html,.htm,.rtf,.epub"
            onChange={(event) => processFile(event.target.files?.[0])}
          />
        </section>

        <aside className="settings-pane" aria-label="声音设置">
          <div className="settings-scroll">
            <div className="settings-header">
              <div><span className="eyebrow">声音</span><h1>朗读设置</h1></div>
              <button className="icon-button" onClick={() => { setEmotion('natural'); setSpeed(language.startsWith('en') ? 0.8 : 1); setFormat('mp3'); setQuality('high') }} title="重置设置" aria-label="重置设置"><RotateCcw size={17} /></button>
            </div>

            <div className="setting-group">
              <div className="setting-label"><label>语言</label></div>
              <div className="segmented language-control">
                {LANGUAGES.map((item) => (
                  <button key={item.id} className={language === item.id ? 'active' : ''} onClick={() => changeLanguage(item.id)}>{item.label}</button>
                ))}
              </div>
            </div>

            <div className="setting-group">
              <div className="setting-label">
                <label>音色</label>
                <div className="voice-label-actions">
                  <span>{voices.length} 个可选</span>
                  <button className={`preview-control ${previewState !== 'idle' ? 'active' : ''}`} onClick={() => previewVoice()}>
                    {previewState === 'loading' ? <LoaderCircle className="spin" size={13} /> : previewState === 'playing' ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
                    {previewState === 'idle' ? '试听' : previewState === 'loading' ? '生成中' : '停止'}
                  </button>
                </div>
              </div>
              <div className="voice-list">
                {voices.map((item) => (
                  <button key={item.id} className={`voice-option ${voice === item.id ? 'active' : ''}`} onClick={() => setVoice(item.id)}>
                    <span className="avatar">{item.name.slice(0, 1)}</span>
                    <span><strong>{item.name}</strong><small>{item.tone}</small></span>
                    <i>{item.gender === 'Female' ? '女声' : '男声'}</i>
                    {voice === item.id && <Check size={15} />}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-group">
              <div className="setting-label"><label>情感</label><span>不同音色表现略有差异</span></div>
              <div className="emotion-grid">
                {catalog.emotions.map((item) => (
                  <button key={item.id} className={emotion === item.id ? 'active' : ''} onClick={() => setEmotion(item.id)}>
                    <strong>{item.name}</strong><small>{item.description}</small>
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-group speed-group">
              <div className="setting-label"><label htmlFor="speed">语速</label><strong>{formatSpeed(speed)}×</strong></div>
              <div className="slider-row"><span>0.5×</span><input id="speed" type="range" min="0.5" max="2" step="0.05" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} /><span>2.0×</span></div>
            </div>

            <div className="setting-group output-setting">
              <div className="setting-label"><label>导出</label></div>
              <div className="output-row">
                <div className="segmented format-control">
                  <button className={format === 'mp3' ? 'active' : ''} onClick={() => setFormat('mp3')}>MP3</button>
                  <button className={format === 'wav' ? 'active' : ''} onClick={() => setFormat('wav')}>WAV</button>
                  <button className={format === 'mp4' ? 'active' : ''} onClick={() => setFormat('mp4')}>MP4</button>
                </div>
                {format === 'mp3' ? (
                  <div className="quality-control">
                    {QUALITY.map((item) => (
                      <button key={item.id} className={quality === item.id ? 'active' : ''} onClick={() => setQuality(item.id)}>
                        <strong>{item.label}</strong><small>{item.detail}</small>
                      </button>
                    ))}
                  </div>
                ) : format === 'wav' ? (
                  <div className="lossless-note"><Volume2 size={17} /><span><strong>PCM 24-bit</strong><small>无损 WAV</small></span></div>
                ) : (
                  <div className="video-note"><Film size={17} /><span><strong>1080p 视频</strong><small>中英双语字幕</small></span></div>
                )}
              </div>
              <div className="subtitle-row">
                <span>字幕节奏</span>
                <div className="segmented subtitle-mode-control" aria-label="字幕节奏">
                  <button className={subtitleMode === 'word' ? 'active' : ''} onClick={() => setSubtitleMode('word')}>逐词</button>
                  <button className={subtitleMode === 'sentence' ? 'active' : ''} onClick={() => setSubtitleMode('sentence')}>短句</button>
                </div>
                <small>{subtitleMode === 'word' ? '播放时只显示当前单词' : '长句按换气自动拆分'}</small>
              </div>
            </div>
          </div>

          <div className="convert-area">
            {isRunning && (
              <div className="job-progress">
                <div><span>{job.message}</span><strong>{job.progress}%</strong></div>
                <div className="progress-track"><i style={{ width: `${job.progress}%` }} /></div>
              </div>
            )}
            {isRunning ? (
              <button className="convert-button cancel" onClick={cancelJob}><Square size={16} fill="currentColor" />取消转换</button>
            ) : (
              <button className="convert-button" onClick={createSpeech} disabled={!text.trim()}><Sparkles size={18} />{format === 'mp4' ? '生成双语朗读视频' : '生成情感语音'}</button>
            )}
          </div>
        </aside>
      </main>

      <footer className="audio-dock">
        <AudioPlayer result={result} title={title} onTimeChange={syncDocumentToPlayback} onPlayingChange={handleDockPlaying} />
      </footer>
      <Toast message={toast} onClose={() => setToast('')} />
      {wordDraft && <VocabularyModal entry={wordDraft} onClose={() => setWordDraft(null)} onSave={saveWord} onLookup={lookupWord} />}
    </div>
  )
}
