"""Offline angle calibration on Deepa Sri et al. v1 (Zenodo 24374607, CC BY 4.0)."""
from collections import Counter, defaultdict
import csv
import hashlib
import io
import json
import math
from pathlib import Path
from statistics import fmean
import sys
from zipfile import ZipFile

SHA = 'b5c2bdce716d196f98b440ff11e5025fb6069ae6007bbdd555594f7c04be032d'


def rows(archive, name):
    with archive.open('Sensors_fusion_data_v1/' + name) as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig'))


def read_joint(archive, joint):
    result = defaultdict(list)
    for row in rows(archive, 'recordings.csv'):
        if row['joint'] != joint:
            continue
        code = row['code']
        key = '_'.join([code, joint, row['side']])
        points = []
        window = 0
        length = 0
        for length, sample in enumerate(rows(archive, 'signals/' + key + '.csv'), 1):
            if abs(float(sample['t_s']) - (length-1)/120) > 1e-6:
                raise ValueError('Unexpected sampling grid')
            if int(sample['in_window']) == 1:
                window += 1
                pair = tuple(float(sample[k]) for k in ('mmc_deg', 'omc_deg'))
                if all(map(math.isfinite, pair)):
                    points.append(pair)
        if length != int(row['n_samples']):
            raise ValueError('Signal length mismatch')
        result[code].append((row['side'], row['class'], window, points))
    if set(result) != {f'S{i:02}' for i in range(1, 31)} or any(
            sorted(r[0] for r in records) != ['L', 'R'] for records in result.values()):
        raise ValueError('Expected two sides per participant')
    return result


def fit(points):
    x_mean = fmean(x for x, y in points)
    y_mean = fmean(y for x, y in points)
    scale = sum((x-x_mean)*(y-y_mean) for x, y in points) / sum((x-x_mean)**2 for x, y in points)
    return scale, y_mean - scale*x_mean


def summarize(records, coefficients, valid_only):
    errors = {'raw': defaultdict(list), 'calibrated': defaultdict(list)}
    classes = Counter()
    window = 0
    a, b = coefficients
    for code, trials in records.items():
        for _, quality, count, points in trials:
            if valid_only and quality != 'valid':
                continue
            classes[quality] += 1
            window += count
            for x, y in points:
                errors['raw'][code].append(x-y)
                errors['calibrated'][code].append(a*x+b-y)
    report = dict(classes=classes, window=window, people=len(errors['raw']))
    for name, grouped in errors.items():
        values = [v for group in grouped.values() for v in group]
        report[name] = dict(n=len(values), mae=fmean(map(abs, values)),
                            rmse=math.sqrt(fmean(v*v for v in values)), bias=fmean(values),
                            subjectMAE=fmean(fmean(map(abs, group)) for group in grouped.values()))
    return report


def experiment(archive, joint):
    data = read_joint(archive, joint)
    groups = {name: {f'S{i:02}': data[f'S{i:02}'] for i in ids} for name, ids in [
        ('train', range(1, 19)), ('development', range(19, 25)), ('test', range(25, 31))]}
    points = [pair for records in groups['train'].values() for _, quality, _, pairs in records
              if quality == 'valid' for pair in pairs]
    coefficients = fit(points)
    output = dict(slope=coefficients[0], intercept=coefficients[1])
    for name, records in groups.items():
        output[name] = {'valid': summarize(records, coefficients, True),
                        'all': summarize(records, coefficients, False)}
    return output


if __name__ == '__main__':
    source = Path(sys.argv[1])
    if hashlib.sha256(source.read_bytes()).hexdigest() != SHA:
        raise ValueError('Unexpected source ZIP')
    with ZipFile(source) as archive:
        print(json.dumps({'protocol': 'standing-v1', 'sha256': SHA,
                          'knee': experiment(archive, 'knee'), 'elbow': experiment(archive, 'elbow')},
                         indent=2, allow_nan=False))
