/* ============================================
   音乐宠物练琴养成器 - JavaScript
   宠物养成 · 练琴检测 · 任务系统 · 商店 · 装饰
   ============================================ */

// ============================================
// 全局错误捕获 - 显示在页面上
// ============================================
var _lastError = '';
var _lastErrorTime = '';
window.onerror = function(msg, url, line, col, err) {
    _lastError = msg + ' (行' + line + ')';
    _lastErrorTime = new Date().toLocaleTimeString();
    updateErrorDisplay();
    return true;
};
window.addEventListener('unhandledrejection', function(e) {
    _lastError = 'Promise错误: ' + (e.reason ? e.reason.message || e.reason : '未知');
    _lastErrorTime = new Date().toLocaleTimeString();
    updateErrorDisplay();
});

function updateErrorDisplay() {
    var el = document.getElementById('errorDisplay');
    if (el) {
        el.textContent = _lastErrorTime + ' - ' + _lastError;
        el.style.display = 'block';
    }
}

// ============================================
// 一、数据定义
// ============================================

var DAILY_TARGET_MINUTES = 40;
var EXP_PER_LEVEL = 100;

var CENTROID_MIN = 150;
var CENTROID_MAX = 3500;
var CENTROID_IDEAL = 600;
var FLATNESS_THRESHOLD = 0.6;

var WINDOW_DURATION_MS = 5000;
var HOLD_TIME_MS = 4000;
var REMINDER_DELAY_MS = 45000;
var REMINDER_COOLDOWN_MS = 60000;

var SENSITIVITY_CONFIG = {
    loose: { label: '宽松', activityThreshold: 0.30, validFocusMin: 40, volumeMin: 8 },
    standard: { label: '标准', activityThreshold: 0.40, validFocusMin: 45, volumeMin: 10 },
    strict: { label: '严格', activityThreshold: 0.55, validFocusMin: 60, volumeMin: 12 },
};

var PET_FORMS = [
    { minLevel: 1, maxLevel: 3, name: '音乐蛋宝宝', cssClass: 'pet-egg' },
    { minLevel: 4, maxLevel: 7, name: '音乐小鸡', cssClass: 'pet-chick' },
    { minLevel: 8, maxLevel: Infinity, name: '音乐大鸡', cssClass: 'pet-rooster' },
];

var SHOP_ITEMS = [
    { id: 'hat', name: '小帽子', icon: '🎩', price: 50, type: 'head' },
    { id: 'bow', name: '蝴蝶结', icon: '🎀', price: 30, type: 'head' },
    { id: 'glasses', name: '小眼镜', icon: '👓', price: 60, type: 'face' },
    { id: 'scarf', name: '围巾', icon: '🧣', price: 40, type: 'body' },
    { id: 'stars', name: '梦幻星星背景', icon: '✨', price: 80, type: 'background' },
    { id: 'note', name: '小音符', icon: '🎵', price: 25, type: 'side' },
    { id: 'piano', name: '小钢琴', icon: '🎹', price: 70, type: 'side' },
];

var SIDE_MISSIONS = [
    { id: 'scale', name: '练习音阶', desc: '认真练习音阶 5 分钟', requiredMinutes: 5, reward: 15 },
    { id: 'arpeggio', name: '练习琶音', desc: '认真练习琶音 5 分钟', requiredMinutes: 5, reward: 15 },
    { id: 'chord', name: '和弦分解', desc: '练习和弦分解 8 分钟', requiredMinutes: 8, reward: 20 },
    { id: 'chord_practice', name: '和弦练习', desc: '练习和弦 10 分钟', requiredMinutes: 10, reward: 25 },
    { id: 'slow_practice', name: '慢练难点小节', desc: '慢速练习难点小节 5 分钟', requiredMinutes: 5, reward: 15 },
    { id: 'full_song', name: '完整演奏一首曲子', desc: '完整演奏一首曲子 15 分钟', requiredMinutes: 15, reward: 30 },
];

// ============================================
// 二、默认数据
// ============================================

function getDefaultData() {
    return {
        level: 1, exp: 0, fullness: 80, mood: 80, coins: 0,
        purchasedItems: [], equippedItems: [],
        todayDate: '', todayValidMinutes: 0, dailyMissionDone: false, dailyRewardClaimed: false,
        sideMissions: SIDE_MISSIONS.map(function(m){ return { id: m.id, status: 'pending' }; }),
        totalPracticeDays: 0, totalValidHours: 0, streakDays: 0, lastPracticeDate: '', records: [],
    };
}

// ============================================
// 三、数据管理
// ============================================

var gameData = null;
var isPracticing = false;
var practiceTimer = null;
var audioContext = null;
var analyser = null;
var microphone = null;
var animationFrameId = null;
var sessionStartTime = 0;
var sessionTotalSeconds = 0;
var sessionValidSeconds = 0;
var sessionFocusScores = [];
var inactivitySeconds = 0;
var reminderInterval = null;
var voiceReminderEnabled = false;

function loadData() {
    try {
        var saved = localStorage.getItem('pianoPetGameData');
        if (saved) {
            var parsed = JSON.parse(saved);
            gameData = Object.assign(getDefaultData(), parsed);
            if (gameData.equippedItems && gameData.equippedItems.length > 0 && typeof gameData.equippedItems[0] === 'string') {
                var oldIds = gameData.equippedItems;
                gameData.equippedItems = oldIds.map(function(id) {
                    var item = SHOP_ITEMS.find(function(i){ return i.id === id; });
                    return item ? { id: id, type: item.type } : null;
                }).filter(function(x){ return x; });
            }
            // 旧数据兼容：将旧"小舞台(stage)"替换为"梦幻星星背景(stars)"
            if (gameData.purchasedItems && gameData.purchasedItems.indexOf('stage') !== -1) {
                if (gameData.purchasedItems.indexOf('stars') === -1) {
                    gameData.purchasedItems.push('stars');
                }
                gameData.purchasedItems = gameData.purchasedItems.filter(function(id){ return id !== 'stage'; });
            }
            if (gameData.equippedItems) {
                var hasStage = gameData.equippedItems.some(function(eq){ return eq.id === 'stage'; });
                if (hasStage && !gameData.equippedItems.some(function(eq){ return eq.id === 'stars'; })) {
                    gameData.equippedItems.push({ id: 'stars', type: 'background' });
                }
                gameData.equippedItems = gameData.equippedItems.filter(function(eq){ return eq.id !== 'stage'; });
            }

            if (!gameData.sideMissions || gameData.sideMissions.length !== SIDE_MISSIONS.length) {
                gameData.sideMissions = getDefaultData().sideMissions;
            }
        } else {
            gameData = getDefaultData();
        }
    } catch (e) {
        gameData = getDefaultData();
        showToast('⚠️ 当前浏览器无法保存数据，刷新后可能会丢失进度。');
    }
    checkDailyReset();
    checkDecay();
}

function saveData() {
    try { localStorage.setItem('pianoPetGameData', JSON.stringify(gameData)); } catch (e) {}
}

function checkDailyReset() {
    var today = getTodayDate();
    if (gameData.todayDate !== today) {
        gameData.todayDate = today;
        gameData.todayValidMinutes = 0;
        gameData.dailyMissionDone = false;
        gameData.dailyRewardClaimed = false;
        saveData();
    }
}

function getTodayDate() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function checkDecay() {
    if (!gameData.lastPracticeDate) return;
    var last = new Date(gameData.lastPracticeDate);
    var now = new Date();
    var diffDays = Math.floor((now - last) / (1000 * 60 * 60 * 24));
    if (diffDays >= 1) {
        var decayTimes = Math.min(diffDays, 10);
        gameData.mood = Math.max(0, gameData.mood - decayTimes * 5);
        gameData.fullness = Math.max(0, gameData.fullness - decayTimes * 5);
        saveData();
        showToast('🐣 宠物有点想你啦，今天来练琴吧！');
    }
}

// ============================================
// 四、宠物系统
// ============================================

function getPetForm(level) {
    for (var i = 0; i < PET_FORMS.length; i++) {
        var form = PET_FORMS[i];
        if (level >= form.minLevel && level <= form.maxLevel) return form;
    }
    return PET_FORMS[PET_FORMS.length - 1];
}

function getExpForNextLevel(level) {
    return level * EXP_PER_LEVEL;
}

function checkLevelUp() {
    var leveledUp = false;
    var evolved = false;
    var oldForm = getPetForm(gameData.level);

    while (true) {
        var needed = getExpForNextLevel(gameData.level);
        if (gameData.exp >= needed) {
            gameData.exp -= needed;
            gameData.level++;
            leveledUp = true;
        } else { break; }
    }

    var newForm = getPetForm(gameData.level);
    if (leveledUp && newForm.name !== oldForm.name) {
        evolved = true;
    }

    if (leveledUp) {
        saveData();
        updateUI();
        showLevelUpModal(leveledUp, evolved, oldForm, newForm);
    }

    return { leveledUp: leveledUp, evolved: evolved, oldForm: oldForm, newForm: newForm };
}

// ============================================
// 五、练琴系统
// ============================================

function startPractice() {
    if (isPracticing) return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showToast('❌ 当前浏览器不支持麦克风检测。');
        return;
    }
    if (!window.AudioContext && !window.webkitAudioContext) {
        showToast('❌ 当前浏览器不支持音频分析功能。');
        return;
    }

    navigator.mediaDevices.getUserMedia({ audio: true }).then(function(stream) {
        microphone = stream;
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        audioContext = new AudioCtx();
        var source = audioContext.createMediaStreamSource(stream);
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser);

        isPracticing = true;
        sessionStartTime = Date.now();
        sessionTotalSeconds = 0;
        sessionValidSeconds = 0;
        sessionFocusScores = [];
        inactivitySeconds = 0;

        safeSetDisabled('startBtn', true);
        safeSetDisabled('startBtn2', true);
        safeSetDisabled('stopBtn', false);
        safeSetDisabled('stopBtn2', false);
        safeSetDisplay('practiceStats', 'block');
        safeSetDisplay('practiceReminder', 'none');

        practiceTimer = setInterval(function() {
            sessionTotalSeconds = Math.floor((Date.now() - sessionStartTime) / 1000);
            updatePracticeDisplay();
        }, 1000);

        startAudioAnalysis();
        startInactivityCheck();
    }).catch(function(err) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            showToast('❌ 没有开启麦克风权限，无法检测练琴声音。你仍然可以查看宠物和任务。');
        } else {
            showToast('❌ 无法访问麦克风：' + err.message);
        }
    });
}

function stopPractice() {
    if (!isPracticing) return;
    isPracticing = false;

    if (practiceTimer) { clearInterval(practiceTimer); practiceTimer = null; }
    if (reminderInterval) { clearInterval(reminderInterval); reminderInterval = null; }
    if (animationFrameId) { cancelAnimationFrame(animationFrameId); animationFrameId = null; }
    if (audioContext) { try { audioContext.close(); } catch(e){} audioContext = null; }
    if (microphone) { microphone.getTracks().forEach(function(track){ track.stop(); }); microphone = null; }
    analyser = null;

    safeSetDisabled('startBtn', false);
    safeSetDisabled('startBtn2', false);
    safeSetDisabled('stopBtn', true);
    safeSetDisabled('stopBtn2', true);
    safeSetDisplay('practiceReminder', 'none');

    calculateRewards();
}

function safeSetDisabled(id, val) {
    var el = document.getElementById(id);
    if (el) el.disabled = val;
}

function safeSetDisplay(id, val) {
    var el = document.getElementById(id);
    if (el) el.style.display = val;
}

function safeText(id, val) {
    var el = document.getElementById(id);
    if (el) el.textContent = val;
}

function safeHTML(id, val) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = val;
}

function getSensitivityConfig() {
    var selected = document.querySelector('input[name="sensitivity"]:checked');
    var mode = selected ? selected.value : 'standard';
    return SENSITIVITY_CONFIG[mode] || SENSITIVITY_CONFIG.standard;
}

function calculatePianoFocusScore(volume, spectralCentroid, spectralFlatness) {
    var score = 0;
    if (volume < 5) { score += 0; }
    else if (volume < 10) { score += Math.round((volume / 10) * 10); }
    else if (volume <= 80) { score += 30; }
    else { score += 25; }

    if (spectralCentroid >= CENTROID_MIN && spectralCentroid <= CENTROID_MAX) {
        var dist = Math.abs(spectralCentroid - CENTROID_IDEAL);
        var maxDist = CENTROID_MAX - CENTROID_IDEAL;
        var centroidScore = Math.round(40 - (dist / maxDist) * 40);
        score += Math.max(5, centroidScore);
    } else if (spectralCentroid > 0 && spectralCentroid < CENTROID_MIN) {
        score += Math.round((spectralCentroid / CENTROID_MIN) * 10);
    } else if (spectralCentroid > CENTROID_MAX) {
        score += Math.round(Math.max(0, 10 - (spectralCentroid - CENTROID_MAX) / 1000));
    }

    if (spectralFlatness < FLATNESS_THRESHOLD) {
        var flatnessScore = Math.round((1 - spectralFlatness / FLATNESS_THRESHOLD) * 30);
        score += Math.max(5, flatnessScore);
    } else if (spectralFlatness < 0.85) {
        score += Math.round((1 - (spectralFlatness - FLATNESS_THRESHOLD) / 0.25) * 10);
    } else {
        score += Math.round(Math.max(0, 5 - (spectralFlatness - 0.85) * 20));
    }

    if (volume < 10 && spectralFlatness > 0.7) { score = Math.round(score * 0.3); }
    if ((spectralCentroid < 100 || spectralCentroid > 4000) && spectralFlatness > 0.5) { score = Math.round(score * 0.4); }

    return Math.min(100, Math.max(0, Math.round(score)));
}

var recentActivityFrames = [];
var lastValidPianoTime = 0;
var isInHoldPeriod = false;
var lastReminderTime = 0;
var isPracticingNow = false;

function startAudioAnalysis() {
    if (!analyser) return;
    var bufferLength = analyser.frequencyBinCount;
    var frequencyData = new Uint8Array(bufferLength);
    var timeDomainData = new Uint8Array(bufferLength);

    recentActivityFrames = [];
    lastValidPianoTime = 0;
    isInHoldPeriod = false;
    lastReminderTime = 0;
    isPracticingNow = false;

    function analyze() {
        if (!isPracticing || !analyser) return;

        analyser.getByteFrequencyData(frequencyData);
        analyser.getByteTimeDomainData(timeDomainData);

        var sum = 0;
        for (var i = 0; i < bufferLength; i++) {
            var val = (timeDomainData[i] - 128) / 128;
            sum += val * val;
        }
        var rms = Math.sqrt(sum / bufferLength);
        var volume = Math.min(100, Math.round(rms * 200));

        var weightedSum = 0;
        var totalEnergy = 0;
        for (var i = 0; i < bufferLength; i++) {
            var freq = (i / bufferLength) * (audioContext.sampleRate / 2);
            var energy = frequencyData[i];
            weightedSum += freq * energy;
            totalEnergy += energy;
        }
        var spectralCentroid = totalEnergy > 0 ? weightedSum / totalEnergy : 0;

        var geometricMean = 0;
        var arithmeticMean = 0;
        var nonZeroCount = 0;
        for (var i = 0; i < bufferLength; i++) {
            if (frequencyData[i] > 0) {
                geometricMean += Math.log(frequencyData[i]);
                arithmeticMean += frequencyData[i];
                nonZeroCount++;
            }
        }
        var spectralFlatness = 0;
        if (nonZeroCount > 0 && arithmeticMean > 0) {
            geometricMean = Math.exp(geometricMean / nonZeroCount);
            arithmeticMean = arithmeticMean / nonZeroCount;
            spectralFlatness = geometricMean / arithmeticMean;
        }

        var pianoFocusScore = calculatePianoFocusScore(volume, spectralCentroid, spectralFlatness);
        var now = Date.now();
        var config = getSensitivityConfig();
        var isLikelyPiano = volume >= config.volumeMin && pianoFocusScore >= 30;

        recentActivityFrames.push({ time: now, volume: volume, focus: pianoFocusScore, isLikelyPiano: isLikelyPiano });
        while (recentActivityFrames.length > 0 && now - recentActivityFrames[0].time > WINDOW_DURATION_MS) {
            recentActivityFrames.shift();
        }

        var totalFrames = recentActivityFrames.length;
        var likelyFrames = recentActivityFrames.filter(function(f){ return f.isLikelyPiano; }).length;
        var activityRatio = totalFrames > 0 ? likelyFrames / totalFrames : 0;
        var avgFocus5s = totalFrames > 0 ? Math.round(recentActivityFrames.reduce(function(s, f){ return s + f.focus; }, 0) / totalFrames) : 0;
        var windowSaysPracticing = activityRatio >= config.activityThreshold;

        if (isLikelyPiano && pianoFocusScore >= config.validFocusMin) {
            lastValidPianoTime = now;
        }

        var timeSinceLastValid = now - lastValidPianoTime;
        isInHoldPeriod = (lastValidPianoTime > 0 && timeSinceLastValid <= HOLD_TIME_MS);
        isPracticingNow = windowSaysPracticing || isInHoldPeriod;

        if (isPracticingNow) {
            inactivitySeconds = 0;
            safeSetDisplay('practiceReminder', 'none');
        } else {
            inactivitySeconds = Math.floor((now - lastValidPianoTime) / 1000);
        }

        sessionFocusScores.push(pianoFocusScore);

        safeText('currentVolume', volume);
        safeText('pianoFocusScore', pianoFocusScore);
        safeText('avgFocus5s', avgFocus5s);

        var statusText = '';
        if (!isPracticingNow) {
            if (volume < 5) { statusText = '🔇 声音太小'; }
            else if (volume < config.volumeMin) { statusText = '🔉 音量不足'; }
            else if (pianoFocusScore < 30) { statusText = '🤔 声音不太像练琴'; }
            else if (timeSinceLastValid > HOLD_TIME_MS && timeSinceLastValid <= 10000) { statusText = '⏸️ 短暂停顿中，仍计入练琴状态'; }
            else { statusText = '😴 可能休息太久了'; }
        } else if (isInHoldPeriod && !windowSaysPracticing) {
            statusText = '⏸️ 短暂停顿中，仍计入练琴状态';
        } else if (pianoFocusScore >= 60) { statusText = '🎵 正在认真练琴！'; }
        else { statusText = '🎹 检测到练琴声音'; }
        safeText('practiceStatus', statusText);

        updateDebugPanel(volume, spectralCentroid, spectralFlatness, pianoFocusScore, statusText, avgFocus5s, activityRatio, timeSinceLastValid);

        animationFrameId = requestAnimationFrame(analyze);
    }
    analyze();
}

function accumulateValidTime() {
    if (!isPracticing) return;
    var config = getSensitivityConfig();
    var now = Date.now();
    var totalFrames = recentActivityFrames.length;
    var likelyFrames = recentActivityFrames.filter(function(f){ return f.isLikelyPiano; }).length;
    var activityRatio = totalFrames > 0 ? likelyFrames / totalFrames : 0;
    var windowSaysPracticing = activityRatio >= config.activityThreshold;
    var timeSinceLastValid = now - lastValidPianoTime;
    var inHold = (lastValidPianoTime > 0 && timeSinceLastValid <= HOLD_TIME_MS);
    if (windowSaysPracticing || inHold) { sessionValidSeconds++; }
}

function startInactivityCheck() {
    if (reminderInterval) clearInterval(reminderInterval);
    lastReminderTime = 0;
    reminderInterval = setInterval(function() {
        if (!isPracticing) return;
        var now = Date.now();
        var timeSinceLastValid = now - lastValidPianoTime;
        var timeSinceLastReminder = now - lastReminderTime;
        var shouldRemind = lastValidPianoTime > 0 && timeSinceLastValid >= REMINDER_DELAY_MS && timeSinceLastReminder >= REMINDER_COOLDOWN_MS;
        if (shouldRemind) {
            safeSetDisplay('practiceReminder', 'block');
            lastReminderTime = now;
            if (voiceReminderEnabled) {
                try {
                    var messages = ['宠物在等你继续练琴哦～', '休息一下也没关系，准备好了就继续吧～'];
                    var msg = messages[Math.floor(Math.random() * messages.length)];
                    var utterance = new SpeechSynthesisUtterance(msg);
                    utterance.lang = 'zh-CN';
                    utterance.rate = 1.0;
                    speechSynthesis.speak(utterance);
                } catch (e) {}
            }
        }
        if (lastValidPianoTime > 0 && timeSinceLastValid < 5000) {
            safeSetDisplay('practiceReminder', 'none');
        }
    }, 5000);
}

function updatePracticeDisplay() {
    var totalMin = Math.floor(sessionTotalSeconds / 60);
    var totalSec = sessionTotalSeconds % 60;
    safeText('sessionTotalTime', String(totalMin).padStart(2, '0') + ':' + String(totalSec).padStart(2, '0'));
    var validMin = Math.floor(sessionValidSeconds / 60);
    var validSec = sessionValidSeconds % 60;
    safeText('sessionValidTime', String(validMin).padStart(2, '0') + ':' + String(validSec).padStart(2, '0'));
    accumulateValidTime();
}

// ============================================
// 六、奖励计算
// ============================================

function calculateRewards() {
    var validMinutes = sessionValidSeconds / 60;
    var avgFocus = sessionFocusScores.length > 0 ? sessionFocusScores.reduce(function(a, b){ return a + b; }, 0) / sessionFocusScores.length : 0;
    var focusCoeff = avgFocus / 100;
    var expReward = 0, coinReward = 0, isShortSession = false;

    if (validMinutes < 1) { isShortSession = true; }
    expReward = Math.max(0, Math.round(validMinutes * focusCoeff * 5));
    coinReward = Math.max(0, Math.round(validMinutes * focusCoeff * 2));

    gameData.exp += expReward;
    gameData.coins += coinReward;
    gameData.mood = Math.min(100, gameData.mood + 5);
    gameData.fullness = Math.max(0, gameData.fullness - 3);

    var leveledUp = false, evolved = false;
    var oldForm = getPetForm(gameData.level);
    while (true) {
        var needed = getExpForNextLevel(gameData.level);
        if (gameData.exp >= needed) { gameData.exp -= needed; gameData.level++; leveledUp = true; }
        else { break; }
    }
    var newForm = getPetForm(gameData.level);
    if (leveledUp && newForm.name !== oldForm.name) { evolved = true; }

    var addedMinutes = Math.round(validMinutes);
    gameData.todayValidMinutes += addedMinutes;

    var today = getTodayDate();
    gameData.records.unshift({ date: today, totalSeconds: sessionTotalSeconds, validSeconds: sessionValidSeconds, avgFocus: Math.round(avgFocus), expGained: expReward, coinsGained: coinReward });
    if (gameData.records.length > 50) { gameData.records = gameData.records.slice(0, 50); }

    if (sessionValidSeconds > 0) {
        var lastDate = gameData.lastPracticeDate;
        if (lastDate !== today) {
            gameData.totalPracticeDays++;
            if (lastDate) {
                var last = new Date(lastDate);
                var todayDate = new Date(today);
                var diffDays = Math.round((todayDate - last) / (1000 * 60 * 60 * 24));
                if (diffDays === 1) { gameData.streakDays++; }
                else if (diffDays > 1) { gameData.streakDays = 1; }
            } else { gameData.streakDays = 1; }
        }
        gameData.lastPracticeDate = today;
        gameData.totalValidHours = Math.round((gameData.totalValidHours * 60 + sessionValidSeconds) / 60 * 10) / 10;
    }

    var dailyCompleted = false, dailyBonus = 0;
    if (gameData.todayValidMinutes >= DAILY_TARGET_MINUTES && !gameData.dailyMissionDone) {
        gameData.dailyMissionDone = true; dailyCompleted = true;
    }
    if (gameData.dailyMissionDone && !gameData.dailyRewardClaimed) {
        dailyBonus = 50; gameData.coins += 50; gameData.dailyRewardClaimed = true;
    }

    var sideMissionProgress = [];
    gameData.sideMissions.forEach(function(sm) {
        if (sm.status === 'active') {
            var mission = SIDE_MISSIONS.find(function(m){ return m.id === sm.id; });
            if (mission && gameData.todayValidMinutes >= mission.requiredMinutes) {
                sm.status = 'done'; sideMissionProgress.push(mission.name);
            }
        }
    });

    saveData();
    updateUI();

    showSummaryModal({ totalSeconds: sessionTotalSeconds, validSeconds: sessionValidSeconds, avgFocus: Math.round(avgFocus), expReward: expReward, coinReward: coinReward, leveledUp: leveledUp, evolved: evolved, oldForm: oldForm, newForm: newForm, dailyCompleted: dailyCompleted, dailyBonus: dailyBonus, sideMissionProgress: sideMissionProgress, isShortSession: isShortSession });

    if (leveledUp) {
        setTimeout(function(){ showLevelUpModal(leveledUp, evolved, oldForm, newForm); }, 500);
    }
}

// ============================================
// 七、宠物互动
// ============================================

function feedPet() {
    if (gameData.coins < 10) { showInteractionFeedback('💰 金币不够啦，练琴赚一点金币吧～', 'error'); return; }
    if (gameData.fullness >= 100) { showInteractionFeedback('🍞 宠物已经吃饱啦！', 'success'); return; }
    gameData.coins -= 10;
    gameData.fullness = Math.min(100, gameData.fullness + 20);
    saveData(); updateUI();
    showInteractionFeedback('🍞 宠物吃饱啦！开心地拍了拍肚子～', 'success');
}

function playWithPet() {
    if (gameData.fullness < 10) { showInteractionFeedback('🍞 宠物有点饿，先喂食吧～', 'error'); return; }
    if (gameData.mood >= 100) { showInteractionFeedback('😊 宠物心情已经很好啦！', 'success'); return; }
    gameData.mood = Math.min(100, gameData.mood + 15);
    gameData.fullness = Math.max(0, gameData.fullness - 10);
    saveData(); updateUI();
    showInteractionFeedback('🎾 宠物开心地跳了起来！', 'success');
}

function showInteractionFeedback(msg, type) {
    var el = document.getElementById('interactionFeedback');
    if (!el) return;
    el.textContent = msg;
    el.className = 'interaction-feedback ' + type;
    setTimeout(function(){ el.className = 'interaction-feedback'; }, 3000);
}

// ============================================
// 八、UI 更新
// ============================================

function updateUI() {
    var d = gameData;
    var form = getPetForm(d.level);

    safeText('petFormName', form.name);
    safeText('petLevelTag', 'Lv.' + d.level + ' · ' + form.name);

    safeSetDisplay('formEgg', form.cssClass === 'pet-egg' ? 'block' : 'none');
    safeSetDisplay('formChick', form.cssClass === 'pet-chick' ? 'block' : 'none');
    safeSetDisplay('formBigChick', form.cssClass === 'pet-rooster' ? 'block' : 'none');

    updateDecorations();

    safeText('level', d.level);
    safeText('exp', d.exp + ' EXP');
    safeText('fullness', d.fullness + ' /100');
    safeText('mood', d.mood + ' /100');
    safeText('coins', d.coins);

    var fb = document.getElementById('fullnessBar');
    if (fb) fb.style.width = d.fullness + '%';
    var mb = document.getElementById('moodBar');
    if (mb) mb.style.width = d.mood + '%';

    var needed = getExpForNextLevel(d.level);
    safeText('nextLevelExp', (needed - d.exp) + ' EXP');

    ['dailyTarget', 'dailyTarget2'].forEach(function(id){ var el = document.getElementById(id); if (el) el.textContent = DAILY_TARGET_MINUTES; });
    ['dailyDone', 'dailyDone2'].forEach(function(id){ var el = document.getElementById(id); if (el) el.textContent = d.todayValidMinutes; });
    var progress = Math.min(100, (d.todayValidMinutes / DAILY_TARGET_MINUTES) * 100);
    ['dailyProgressBar', 'dailyProgressBar2'].forEach(function(id){ var el = document.getElementById(id); if (el) el.style.width = progress + '%'; });

    var statusText = d.dailyMissionDone
        ? (d.dailyRewardClaimed ? '🎉 今日主线任务完成！奖励已领取！' : '🎉 今日主线任务完成！领取 +50 金币奖励！')
        : '💪 继续加油练琴吧！还差 ' + Math.max(0, DAILY_TARGET_MINUTES - d.todayValidMinutes) + ' 分钟';
    ['dailyMissionStatus', 'dailyMissionStatus2'].forEach(function(id){ var el = document.getElementById(id); if (el) el.textContent = statusText; });

    safeText('totalDays', d.totalPracticeDays);
    safeText('totalHours', d.totalValidHours);
    safeText('streakDays', d.streakDays);
    safeText('shopCoins', d.coins);

    updateRecords();
    updateSideMissions();
    updateShop();
    updateButtonTestPanel();
}

function updateDecorations() {
    var petCard = document.getElementById('petDisplayCard');
    if (petCard) petCard.classList.remove('star-bg');

    var outfitTags = document.getElementById('outfitTags');
    if (!outfitTags) return;

    if (!gameData.equippedItems || gameData.equippedItems.length === 0) {
        outfitTags.innerHTML = '<span class="outfit-empty">还没有装备装饰哦～</span>';
        return;
    }

    var html = '';
    gameData.equippedItems.forEach(function(eq) {
        var item = SHOP_ITEMS.find(function(i){ return i.id === eq.id; });
        if (!item) return;

        // 背景装饰：同时改变卡片背景
        if (item.type === 'background' && item.id === 'stars' && petCard) {
            petCard.classList.add('star-bg');
        }

        // 所有装饰都显示为标签
        html += '<span class="outfit-tag">' + item.icon + ' ' + item.name + '</span>';
    });

    outfitTags.innerHTML = html || '<span class="outfit-empty">还没有装备装饰哦～</span>';
}

// ============================================
// 九、弹窗
// ============================================

function showSummaryModal(data) {
    var body = document.getElementById('summaryBody');
    if (!body) return;

    var totalMin = Math.floor(data.totalSeconds / 60);
    var totalSec = data.totalSeconds % 60;
    var validMin = Math.floor(data.validSeconds / 60);
    var validSec = data.validSeconds % 60;

    var html = '';
    html += '<p>⏱ 本次总练琴时长：<span class="highlight">' + String(totalMin).padStart(2, '0') + ':' + String(totalSec).padStart(2, '0') + '</span></p>';
    html += '<p>✅ 有效练琴时长：<span class="highlight">' + String(validMin).padStart(2, '0') + ':' + String(validSec).padStart(2, '0') + '</span></p>';
    html += '<p>🎵 平均钢琴认真度：<span class="highlight">' + data.avgFocus + '</span></p>';
    html += '<p>📈 获得经验：<span class="highlight">+' + data.expReward + ' EXP</span></p>';
    html += '<p>🪙 获得金币：<span class="coins-highlight">+' + data.coinReward + ' 🪙</span></p>';

    if (data.isShortSession) {
        html += '<p style="color:#ff8a9e;font-weight:bold;">💪 再多练一会儿，宠物会成长得更快哦！</p>';
    }

    if (data.leveledUp) {
        html += '<p style="color:#ff6b8a;font-weight:bold;">🎊 宠物升级啦！当前等级：' + gameData.level + '</p>';
    }
    if (data.evolved) {
        html += '<p style="color:#ff6b8a;font-weight:bold;">🌟 宠物进化啦！现在是' + data.newForm.name + '！</p>';
    }
    if (data.dailyCompleted) {
        html += '<p style="color:#f5a623;font-weight:bold;">🎉 今日主线任务完成！获得 +' + data.dailyBonus + ' 金币奖励！</p>';
    }
    if (data.sideMissionProgress.length > 0) {
        html += '<p style="color:#8dd88d;font-weight:bold;">🌟 支线任务有进展：' + data.sideMissionProgress.join('、') + ' 已完成！</p>';
    }

    html += '<p style="margin-top:8px;color:#b0a090;font-size:13px;">今天也很棒！宠物又成长了一点点～</p>';

    body.innerHTML = html;
    var modal = document.getElementById('summaryModal');
    if (modal) modal.style.display = 'flex';
}

function showLevelUpModal(leveledUp, evolved, oldForm, newForm) {
    var body = document.getElementById('levelUpBody');
    if (!body) return;

    var html = '';
    if (evolved) {
        html += '<p style="text-align:center;font-size:48px;margin:10px 0;">🌟</p>';
        html += '<p style="text-align:center;font-size:18px;font-weight:bold;color:#ff6b8a;">宠物进化啦！</p>';
        html += '<p style="text-align:center;">' + oldForm.name + ' → ' + newForm.name + '</p>';
    } else {
        html += '<p style="text-align:center;font-size:48px;margin:10px 0;">🎊</p>';
        html += '<p style="text-align:center;font-size:18px;font-weight:bold;color:#ff6b8a;">恭喜！宠物升级啦！</p>';
    }
    html += '<p style="text-align:center;">当前等级：<span class="highlight">Lv.' + gameData.level + '</span></p>';
    html += '<p style="text-align:center;color:#b0a090;font-size:13px;">继续练琴，让宠物变得更强吧！</p>';

    body.innerHTML = html;
    var modal = document.getElementById('levelUpModal');
    if (modal) modal.style.display = 'flex';
}

// ============================================
// 十、商店系统
// ============================================

function updateShop() {
    var container = document.getElementById('shopItems');
    if (!container) return;

    var html = '';
    SHOP_ITEMS.forEach(function(item) {
        var isPurchased = gameData.purchasedItems.indexOf(item.id) !== -1;
        var isEquipped = gameData.equippedItems.some(function(eq){ return eq.id === item.id; });
        var canAfford = gameData.coins >= item.price;

        html += '<div class="shop-item">';
        html += '<div class="shop-item-icon">' + item.icon + '</div>';
        html += '<div class="shop-item-name">' + item.name + '</div>';
        html += '<div class="shop-item-type">' + item.type + '</div>';
        html += '<div class="shop-item-price">🪙 ' + item.price + '</div>';
        html += '<div class="shop-item-actions">';

        if (!isPurchased) {
            html += '<button class="btn btn-buy btn-small" onclick="buyItem(\'' + item.id + '\')" ' + (canAfford ? '' : 'disabled') + '>购买</button>';
        } else if (!isEquipped) {
            html += '<button class="btn btn-equip btn-small" onclick="equipItem(\'' + item.id + '\')">装备</button>';
        } else {
            html += '<button class="btn btn-equip equipped btn-small" onclick="unequipItem(\'' + item.id + '\')">已装备</button>';
        }

        html += '</div></div>';
    });

    container.innerHTML = html;
}

function buyItem(itemId) {
    var item = SHOP_ITEMS.find(function(i){ return i.id === itemId; });
    if (!item) return;
    if (gameData.coins < item.price) { showToast('💰 金币不够啦，练琴赚一点金币吧～'); return; }
    if (gameData.purchasedItems.indexOf(itemId) !== -1) { showToast('已经购买过了～'); return; }

    gameData.coins -= item.price;
    gameData.purchasedItems.push(itemId);
    saveData();
    updateUI();
    showToast('🎉 成功购买 ' + item.name + '！');
}

function equipItem(itemId) {
    var item = SHOP_ITEMS.find(function(i){ return i.id === itemId; });
    if (!item) return;
    if (gameData.purchasedItems.indexOf(itemId) === -1) { showToast('请先购买再装备～'); return; }
    if (gameData.equippedItems.some(function(eq){ return eq.id === itemId; })) { showToast('已经装备了～'); return; }

    // 同一类型只能装备一个：先移除同类型的旧装备
    gameData.equippedItems = gameData.equippedItems.filter(function(eq) {
        return eq.type !== item.type;
    });

    gameData.equippedItems.push({ id: itemId, type: item.type });
    saveData();
    updateUI();
    showToast('🎀 已装备 ' + item.name + '！');
}

function unequipItem(itemId) {
    gameData.equippedItems = gameData.equippedItems.filter(function(eq){ return eq.id !== itemId; });
    saveData();
    updateUI();
    showToast('已卸下装备');
}

// ============================================
// 十一、支线任务系统
// ============================================

function updateSideMissions() {
    var container = document.getElementById('sideMissions');
    if (!container) return;

    var html = '';
    SIDE_MISSIONS.forEach(function(mission) {
        var sm = gameData.sideMissions.find(function(s){ return s.id === mission.id; });
        if (!sm) return;

        var statusText = '';
        var statusClass = '';
        if (sm.status === 'pending') { statusText = '未领取'; statusClass = ''; }
        else if (sm.status === 'active') { statusText = '进行中'; statusClass = 'active'; }
        else if (sm.status === 'done') { statusText = '已完成'; statusClass = 'done'; }
        else if (sm.status === 'claimed') { statusText = '已领取'; statusClass = 'claimed'; }

        html += '<div class="mission-item' + (sm.status === 'done' || sm.status === 'claimed' ? ' completed' : '') + '">';
        html += '<div class="mission-item-header">';
        html += '<span class="mission-name">' + mission.name + '</span>';
        html += '<span class="mission-status-badge ' + statusClass + '">' + statusText + '</span>';
        html += '</div>';
        html += '<div class="mission-desc">' + mission.desc + '</div>';
        html += '<div class="mission-reward">🪙 奖励 ' + mission.reward + ' 金币</div>';
        html += '<div class="mission-actions">';

        if (sm.status === 'pending') {
            html += '<button class="btn btn-primary btn-small" onclick="acceptSideMission(\'' + mission.id + '\')">领取任务</button>';
        } else if (sm.status === 'active') {
            html += '<button class="btn btn-secondary btn-small" onclick="completeSideMission(\'' + mission.id + '\')">手动完成</button>';
        } else if (sm.status === 'done') {
            html += '<button class="btn btn-buy btn-small" onclick="claimSideMissionReward(\'' + mission.id + '\')">领取奖励</button>';
        }

        html += '</div></div>';
    });

    container.innerHTML = html;
}

function acceptSideMission(missionId) {
    var sm = gameData.sideMissions.find(function(s){ return s.id === missionId; });
    if (!sm) return;
    if (sm.status !== 'pending') { showToast('这个任务已经领取过了～'); return; }
    sm.status = 'active';
    saveData();
    updateUI();
    showToast('🌟 已领取任务，练琴达标后记得来领取奖励哦！');
}

function completeSideMission(missionId) {
    var sm = gameData.sideMissions.find(function(s){ return s.id === missionId; });
    if (!sm) return;
    if (sm.status !== 'active') { showToast('这个任务还没有领取～'); return; }
    sm.status = 'done';
    saveData();
    updateUI();
    showToast('🎉 任务完成！快来领取奖励吧！');
}

function claimSideMissionReward(missionId) {
    var sm = gameData.sideMissions.find(function(s){ return s.id === missionId; });
    if (!sm) return;
    if (sm.status !== 'done') { showToast('任务还没有完成哦～'); return; }
    var mission = SIDE_MISSIONS.find(function(m){ return m.id === missionId; });
    if (!mission) return;
    gameData.coins += mission.reward;
    sm.status = 'claimed';
    saveData();
    updateUI();
    showToast('🪙 获得 ' + mission.reward + ' 金币奖励！');
}

// ============================================
// 十二、练琴记录
// ============================================

function updateRecords() {
    var container = document.getElementById('recordsList');
    if (!container) return;

    if (!gameData.records || gameData.records.length === 0) {
        container.innerHTML = '<p class="empty-hint">还没有练琴记录，快去练琴吧！🎹</p>';
        return;
    }

    var html = '';
    var count = 0;
    gameData.records.forEach(function(rec) {
        if (count >= 5) return;
        count++;

        var totalMin = Math.floor(rec.totalSeconds / 60);
        var totalSec = rec.totalSeconds % 60;
        var validMin = Math.floor(rec.validSeconds / 60);
        var validSec = rec.validSeconds % 60;

        html += '<div class="record-item">';
        html += '<div class="record-date">📅 ' + rec.date + '</div>';
        html += '<div class="record-details">';
        html += '<span>⏱ ' + String(totalMin).padStart(2, '0') + ':' + String(totalSec).padStart(2, '0') + '</span>';
        html += '<span>✅ ' + String(validMin).padStart(2, '0') + ':' + String(validSec).padStart(2, '0') + '</span>';
        html += '<span>🎵 ' + rec.avgFocus + '</span>';
        html += '<span>📈 +' + rec.expGained + 'EXP</span>';
        html += '<span>🪙 +' + rec.coinsGained + '</span>';
        html += '</div></div>';
    });

    container.innerHTML = html;
}

// ============================================
// 十三、调试面板
// ============================================

function updateDebugPanel(volume, centroid, flatness, focus, status, avgFocus5s, activityRatio, timeSinceLastValid) {
    safeText('debugVolume', volume);
    safeText('debugCentroid', Math.round(centroid) + ' Hz');
    safeText('debugFlatness', flatness.toFixed(2));
    safeText('debugFocus', focus);
    safeText('debugAvgFocus5s', avgFocus5s);
    safeText('debugFrameCount', recentActivityFrames.length);
    safeText('debugActivityRatio', Math.round(activityRatio * 100) + '%');
    safeText('debugLastValidTime', lastValidPianoTime > 0 ? Math.floor((Date.now() - lastValidPianoTime) / 1000) + '秒前' : '从未检测到');
    safeText('debugLastReminderTime', lastReminderTime > 0 ? Math.floor((Date.now() - lastReminderTime) / 1000) + '秒前' : '从未提醒');
    safeText('debugSensitivity', getSensitivityConfig().label);
    safeText('debugInHold', isInHoldPeriod ? '✅ 是' : '❌ 否');
    safeText('debugCounting', isPracticingNow ? '✅ 是' : '❌ 否');
    safeText('debugStatus', status);
    safeText('debugTotalSec', sessionTotalSeconds);
    safeText('debugValidSec', sessionValidSeconds);
    safeText('debugInactiveSec', inactivitySeconds);
    var avgFocusAll = sessionFocusScores.length > 0 ? Math.round(sessionFocusScores.reduce(function(a,b){ return a+b; }, 0) / sessionFocusScores.length) : 0;
    safeText('debugAvgFocus', avgFocusAll);
    safeText('debugCoins', gameData ? gameData.coins : 0);
    safeText('debugPurchased', gameData ? gameData.purchasedItems.length : 0);
    safeText('debugEquipped', gameData ? gameData.equippedItems.length : 0);
}

// ============================================
// 十四、按钮测试面板
// ============================================

function updateButtonTestPanel() {
    var panel = document.getElementById('buttonTestPanel');
    if (!panel) return;

    var checks = [
        { name: '首页开始练琴(homeStartBtn)', id: 'homeStartBtn' },
        { name: '练琴页开始练琴(startBtn)', id: 'startBtn' },
        { name: '练琴页开始练琴(startBtn2)', id: 'startBtn2' },
        { name: '结束练琴(stopBtn)', id: 'stopBtn' },
        { name: '结束练琴(stopBtn2)', id: 'stopBtn2' },
        { name: '重置数据', id: 'resetBtn' },
        { name: '测试+100金币', id: 'testCoinsBtn' },
        { name: '测试+100EXP', id: 'testExp100Btn' },
        { name: '测试+500EXP', id: 'testExp500Btn' },
        { name: '喂食', id: 'feedBtn' },
        { name: '玩耍', id: 'playBtn' },
    ];

    var html = '<table style="width:100%;font-size:11px;border-collapse:collapse;">';
    html += '<tr><th style="text-align:left;padding:2px 4px;border-bottom:1px solid #eee;">按钮</th><th style="text-align:center;padding:2px 4px;border-bottom:1px solid #eee;">状态</th></tr>';

    checks.forEach(function(check) {
        var el = document.getElementById(check.id);
        var status = el ? '✅ 已绑定' : '❌ 未找到';
        html += '<tr><td style="padding:2px 4px;border-bottom:1px solid #f5f0eb;">' + check.name + '</td>';
        html += '<td style="text-align:center;padding:2px 4px;border-bottom:1px solid #f5f0eb;' + (el ? 'color:#4a8a4a;' : 'color:#c05050;font-weight:bold;') + '">' + status + '</td></tr>';
    });

    html += '<tr><td style="padding:2px 4px;border-bottom:1px solid #f5f0eb;">正在练琴</td>';
    html += '<td style="text-align:center;padding:2px 4px;border-bottom:1px solid #f5f0eb;">' + (isPracticing ? '✅ 是' : '❌ 否') + '</td></tr>';
    html += '<tr><td style="padding:2px 4px;border-bottom:1px solid #f5f0eb;">麦克风已启动</td>';
    html += '<td style="text-align:center;padding:2px 4px;border-bottom:1px solid #f5f0eb;">' + (microphone ? '✅ 是' : '❌ 否') + '</td></tr>';
    html += '<tr><td style="padding:2px 4px;border-bottom:1px solid #f5f0eb;">金币</td><td style="text-align:center;padding:2px 4px;border-bottom:1px solid #f5f0eb;">' + (gameData ? gameData.coins : 0) + '</td></tr>';
    html += '<tr><td style="padding:2px 4px;border-bottom:1px solid #f5f0eb;">等级</td><td style="text-align:center;padding:2px 4px;border-bottom:1px solid #f5f0eb;">' + (gameData ? gameData.level : 1) + '</td></tr>';
    html += '<tr><td style="padding:2px 4px;border-bottom:1px solid #f5f0eb;">经验</td><td style="text-align:center;padding:2px 4px;border-bottom:1px solid #f5f0eb;">' + (gameData ? gameData.exp : 0) + '</td></tr>';

    html += '</table>';
    panel.innerHTML = html;
}

// ============================================
// 十五、Toast 提示
// ============================================

function showToast(msg) {
    var existing = document.querySelector('.toast-msg');
    if (existing) existing.remove();

    var toast = document.createElement('div');
    toast.className = 'toast-msg';
    toast.textContent = msg;
    document.body.appendChild(toast);

    setTimeout(function() {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 2500);
}

// ============================================
// 十六、重置数据
// ============================================

function resetAllData() {
    if (!confirm('确定要清空所有宠物和练琴数据吗？')) return;
    try { localStorage.removeItem('pianoPetGameData'); } catch(e) {}
    gameData = getDefaultData();
    saveData();
    updateUI();
    showToast('✅ 数据已重置');
}

// ============================================
// 十七、测试功能
// ============================================

function testAddCoins() {
    gameData.coins += 100;
    saveData();
    updateUI();
    showToast('💰 已增加 100 金币用于测试');
}

function testAddExp100() {
    gameData.exp += 100;
    var result = checkLevelUp();
    if (!result.leveledUp) {
        saveData();
        updateUI();
        showToast('📈 已增加 100 EXP');
    }
}

function testAddExp500() {
    gameData.exp += 500;
    var result = checkLevelUp();
    if (!result.leveledUp) {
        saveData();
        updateUI();
        showToast('📈 已增加 500 EXP');
    }
}

// ============================================
// 十八、导航
// ============================================

function switchPage(pageName) {
    document.querySelectorAll('.page').forEach(function(p){ p.classList.remove('active'); });
    var target = document.getElementById('page-' + pageName);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach(function(n){ n.classList.remove('active'); });
    var navItem = document.querySelector('.nav-item[data-page="' + pageName + '"]');
    if (navItem) navItem.classList.add('active');

    if (pageName === 'shop') updateShop();
    if (pageName === 'missions') updateSideMissions();
    if (pageName === 'records') updateRecords();
}

// ============================================
// 十九、初始化
// ============================================

function init() {
    // 加载数据
    loadData();

    // 更新 UI
    updateUI();

    // 首页"开始练琴"按钮 - 跳转到练琴页
    var homeStartBtn = document.getElementById('homeStartBtn');
    if (homeStartBtn) homeStartBtn.addEventListener('click', function() {
        switchPage('practice');
    });

    // 练琴页"开始练琴"按钮 - 真正开始检测
    var startBtn = document.getElementById('startBtn');
    if (startBtn) startBtn.addEventListener('click', startPractice);
    var startBtn2 = document.getElementById('startBtn2');
    if (startBtn2) startBtn2.addEventListener('click', startPractice);

    // 结束练琴按钮
    var stopBtn = document.getElementById('stopBtn');
    if (stopBtn) stopBtn.addEventListener('click', stopPractice);
    var stopBtn2 = document.getElementById('stopBtn2');
    if (stopBtn2) stopBtn2.addEventListener('click', stopPractice);

    // 喂食
    var feedBtn = document.getElementById('feedBtn');
    if (feedBtn) feedBtn.addEventListener('click', feedPet);

    // 玩耍
    var playBtn = document.getElementById('playBtn');
    if (playBtn) playBtn.addEventListener('click', playWithPet);

    // 重置数据
    var resetBtn = document.getElementById('resetBtn');
    if (resetBtn) resetBtn.addEventListener('click', resetAllData);

    // 测试按钮
    var testCoinsBtn = document.getElementById('testCoinsBtn');
    if (testCoinsBtn) testCoinsBtn.addEventListener('click', testAddCoins);
    var testExp100Btn = document.getElementById('testExp100Btn');
    if (testExp100Btn) testExp100Btn.addEventListener('click', testAddExp100);
    var testExp500Btn = document.getElementById('testExp500Btn');
    if (testExp500Btn) testExp500Btn.addEventListener('click', testAddExp500);

    // 弹窗关闭
    var closeSummaryBtn = document.getElementById('closeSummaryBtn');
    if (closeSummaryBtn) closeSummaryBtn.addEventListener('click', function(){
        var modal = document.getElementById('summaryModal');
        if (modal) modal.style.display = 'none';
    });
    var closeLevelUpBtn = document.getElementById('closeLevelUpBtn');
    if (closeLevelUpBtn) closeLevelUpBtn.addEventListener('click', function(){
        var modal = document.getElementById('levelUpModal');
        if (modal) modal.style.display = 'none';
    });

    // 语音提醒开关
    var voiceToggle = document.getElementById('voiceReminderToggle');
    if (voiceToggle) voiceToggle.addEventListener('change', function(){
        voiceReminderEnabled = this.checked;
    });

    // 导航
    document.querySelectorAll('.nav-item').forEach(function(item) {
        item.addEventListener('click', function() {
            var page = this.getAttribute('data-page');
            if (page) switchPage(page);
        });
    });

    // 调试面板折叠
    var debugToggle = document.getElementById('debugToggle');
    if (debugToggle) {
        debugToggle.addEventListener('click', function() {
            var content = document.getElementById('debugContent');
            var arrow = document.getElementById('debugArrow');
            if (content && arrow) {
                var isOpen = content.style.display !== 'none';
                content.style.display = isOpen ? 'none' : 'flex';
                arrow.classList.toggle('open', !isOpen);
            }
        });
    }

    // 灵敏度切换
    document.querySelectorAll('input[name="sensitivity"]').forEach(function(radio) {
        radio.addEventListener('change', function() {
            var config = getSensitivityConfig();
            showToast('🎛️ 已切换为' + config.label + '模式');
        });
    });

    // 错误显示区域
    var errorEl = document.getElementById('errorDisplay');
    if (errorEl) errorEl.style.display = 'none';

    // 更新按钮测试面板
    updateButtonTestPanel();
}

// 页面加载完成后初始化
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
