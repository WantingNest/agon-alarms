import Foundation
import AVFoundation
import CryptoKit

/// Turns a line ("On your feet! Time for leg day! Move it!") into an alarm sound in the coach's voice.
/// Clips are made by Agōn's voice service, converted to .caf (what iOS alarms can play) and kept in
/// Library/Sounds, where alarms look for custom sounds. Returns nil when no clip can be made, so the
/// alarm falls back to the standard sound.
enum CoachSound {
    static let api = "https://agon-voice.willverwey.workers.dev"

    static var dir: URL {
        let d = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0].appendingPathComponent("Sounds", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }

    static func fileName(voice: String, text: String) -> String {
        let h = SHA256.hash(data: Data("\(voice)|\(text)".utf8)).prefix(10).map { String(format: "%02x", $0) }.joined()
        return "agon_\(h).caf"
    }

    /// The sound's file name (for AlarmKit), making it first if needed.
    static func make(voice: String, text: String) async -> String? {
        let name = fileName(voice: voice, text: text), out = dir.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: out.path) { return name }
        var c = URLComponents(string: "\(api)/speak")!
        c.queryItems = [URLQueryItem(name: "voice", value: voice), URLQueryItem(name: "text", value: text)]
        guard let url = c.url else { return nil }
        do {
            var req = URLRequest(url: url); req.timeoutInterval = 25
            let (data, resp) = try await URLSession.shared.data(for: req)
            let type = (resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? ""
            guard (resp as? HTTPURLResponse)?.statusCode == 200, type.contains("audio"), data.count > 1000 else { return nil }
            let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mp3")
            try data.write(to: tmp)
            defer { try? FileManager.default.removeItem(at: tmp) }
            try convert(tmp, to: out)
            return name
        } catch {
            try? FileManager.default.removeItem(at: out)
            return nil
        }
    }

    /// mp3 → 16-bit mono .caf, the line said three times with a short gap (max 30 s for alarms).
    private static func convert(_ src: URL, to dst: URL) throws {
        let input = try AVAudioFile(forReading: src)
        let fmt = input.processingFormat
        let frames = AVAudioFrameCount(input.length)
        guard let clip = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: frames) else { throw CocoaError(.fileReadCorruptFile) }
        try input.read(into: clip)

        let sr = fmt.sampleRate, gap = AVAudioFrameCount(sr * 0.7)
        let reps = max(1, min(3, Int(28.0 * sr / Double(clip.frameLength + gap))))
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: sr, AVNumberOfChannelsKey: 1,
            AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        ]
        let output = try AVAudioFile(forWriting: dst, settings: settings, commonFormat: .pcmFormatFloat32, interleaved: false)
        guard let mono = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: sr, channels: 1, interleaved: false),
              let one = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: clip.frameLength),
              let silence = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: gap),
              let srcData = clip.floatChannelData, let dstData = one.floatChannelData else { throw CocoaError(.fileWriteUnknown) }
        // mix down to mono and lift quiet clips so the alarm is loud
        let n = Int(clip.frameLength), ch = Int(fmt.channelCount)
        var peak: Float = 0.001
        for i in 0..<n {
            var v: Float = 0
            for c in 0..<ch { v += srcData[c][i] }
            v /= Float(ch); dstData[0][i] = v; peak = max(peak, abs(v))
        }
        let gain = min(4, 0.95 / peak)
        for i in 0..<n { dstData[0][i] *= gain }
        one.frameLength = clip.frameLength
        silence.frameLength = gap
        for r in 0..<reps {
            try output.write(from: one)
            if r < reps - 1 { try output.write(from: silence) }
        }
    }

    /// Remove sounds no alarm uses any more.
    static func prune(keep: Set<String>) {
        let files = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
        for f in files where f.hasPrefix("agon_") && !keep.contains(f) {
            try? FileManager.default.removeItem(at: dir.appendingPathComponent(f))
        }
    }
}
