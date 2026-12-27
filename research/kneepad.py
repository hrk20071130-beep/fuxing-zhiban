"""KneE-PAD IMU-only trial classification. No raw records or model export."""
from array import array
from ast import literal_eval
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import fmean
import sys
from zipfile import ZipFile

LABELS = (3, 4, 5)
MD5 = '7fb619392dd7cb5cf46ed30a8d94f224'


def features(data):
    if not data.startswith(b'\x93NUMPY\x01\x00'):
        raise ValueError('Unexpected NPY version')
    end = 10 + int.from_bytes(data[8:10], 'little')
    info = literal_eval(data[10:end].decode('ascii'))
    channels, length = info['shape']
    if info['descr'] != '<f8' or info['fortran_order'] or channels != 48 or length < 2:
        raise ValueError('Unexpected IMU format')
    values = array('d', data[end:])
    if sys.byteorder == 'big':
        values.byteswap()
    if len(values) != channels * length:
        raise ValueError('Invalid trial length')
    if not all(map(math.isfinite, values)):
        return None
    result = []
    for pos in range(0, len(values), length):
        row = values[pos:pos+length]
        mean = fmean(row)
        sd = math.sqrt(fmean((v-mean)**2 for v in row))
        result.extend((mean, sd, max(row)-min(row)))
    return result


def split(subject):
    if not 1 <= subject <= 31:
        raise ValueError('Unknown participant')
    if subject <= 19:
        return 'train'
    return 'development' if subject <= 25 else 'test'


def load(archive):
    groups = defaultdict(list)
    missing = Counter()
    seen = {}
    duplicates = 0
    for member in archive.infolist():
        match = re.fullmatch(r'dataset/Subject_(\d+)/([345])/Trial_\d+/imu.npy', member.filename)
        if not match:
            continue
        subject, label = map(int, match.groups())
        group = split(subject)
        data = archive.read(member)
        digest = hashlib.sha256(data).digest()
        if digest in seen:
            if seen[digest] != group:
                raise ValueError('Duplicate IMU trial across groups')
            duplicates += 1
        seen[digest] = group
        vector = features(data)
        if vector is None:
            missing[group] += 1
        else:
            groups[group].append((subject, label, vector))
    if sum(map(len, groups.values())) + missing.total() != 914:
        raise ValueError('Incomplete task selection')
    return groups, missing, duplicates


def fit(training):
    counts = Counter(y for _, y, _ in training)
    majority = max(LABELS, key=counts.get)
    vectors = [v for _, _, v in training]
    spread = []
    for column in zip(*vectors):
        mean = fmean(column)
        spread.append(math.sqrt(fmean((x-mean)**2 for x in column)) or 1)
    centers = {}
    for label in LABELS:
        rows = [v for _, y, v in training if y == label]
        centers[label] = [fmean(column) for column in zip(*rows)]

    def predict(vector):
        def distance(label):
            return sum(((x-c)/s)**2 for x, c, s in zip(vector, centers[label], spread))
        return min(LABELS, key=distance)

    return majority, predict


def evaluate(rows, predict):
    matrix = [[0]*3 for _ in LABELS]
    correct = defaultdict(list)
    for subject, label, vector in rows:
        result = predict(vector)
        matrix[label-3][result-3] += 1
        correct[subject].append(int(label == result))
    scores = {}
    for i, label in enumerate(LABELS):
        tp = matrix[i][i]
        n = sum(matrix[i])
        outputs = sum(row[i] for row in matrix)
        scores[label] = dict(support=n, precision=tp/outputs if outputs else None,
                             recall=tp/n if n else None, f1=2*tp/(n+outputs) if n+outputs else None)
    return dict(matrix=matrix, scores=scores, accuracy=sum(matrix[i][i] for i in range(3))/len(rows),
                macroF1=fmean(scores[k]['f1'] for k in LABELS),
                subjectAccuracy=fmean(fmean(v) for v in correct.values()))


def run(path):
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'md5').hexdigest() != MD5:
            raise ValueError('Unexpected KneE-PAD archive')
    with ZipFile(path) as archive:
        groups, missing, duplicates = load(archive)
    majority, predict = fit(groups['train'])
    result = dict(protocol='kneepad-v1', md5=MD5, withinGroupDuplicates=duplicates,
                  majorityLabel=majority, labels=LABELS)
    for name in ('train', 'development', 'test'):
        trials = groups[name]
        result[name] = dict(people=len({s for s, _, _ in trials}), trials=len(trials),
                            nonfinite=missing[name], constant=evaluate(trials, lambda x: majority),
                            centroid=evaluate(trials, predict))
    return result


if __name__ == '__main__':
    print(json.dumps(run(Path(sys.argv[1])), indent=2, allow_nan=False))
