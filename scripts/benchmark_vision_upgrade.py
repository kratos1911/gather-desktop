"""Compare local photo captions on public references and synthetic Gather fixtures."""
import argparse
import json
import re
import statistics
import time
from pathlib import Path
from threading import Event, Thread

from services.worker.photo_caption import CaptionUnavailable, OnnxPhotoCaptioner
from services.worker.photo_visuals import prepare_pixels

COUNT_ERRORS = {
    'dog': r'\b(two|three|four|five|[2-5])(?: \w+){0,3} dogs?\b',
    'pair': r'\b(three|four|five|[3-5])(?: \w+){0,3} (men|people|persons)\b',
    'astronaut': r'\b(two|three|four|five|[2-5])(?: \w+){0,3} (people|persons|astronauts)\b',
    'cartoon': r'\b(three|four|five|[3-5])(?: \w+){0,3} cats?\b',
}


def count_error(case, caption):
    pattern = COUNT_ERRORS.get(case)
    return bool(pattern and re.search(pattern,caption,re.I))


def cases(root, output):
    from PIL import Image, ImageDraw

    fixtures = [
        ('red-car', root/'fixtures/red-car-0.png', ('red', 'car|vehicle|automobile')),
        ('blue-car', root/'fixtures/blue-car-0.png', ('blue', 'car|vehicle|automobile')),
        ('red-bike', root/'fixtures/red-bicycle-0.png', ('red', 'bike|bicycle')),
        ('blue-bike', root/'fixtures/blue-bicycle-0.png', ('blue', 'bike|bicycle')),
        ('invoice', root/'fixtures/invoice-0.png', ('invoice|bill|receipt|document',)),
        ('dog', root/'real-fixtures/dog.jpg', ('dog|puppy', 'grass|grassy|lawn|outdoor')),
        ('bee', root/'real-fixtures/bee.jpg', ('bee|insect', 'flower|blossom')),
        ('bus', root/'real-fixtures/bus.jpg', ('bus',)),
        ('pair', root/'people-reference/pair.jpg', ('two men|two people|pair of men',)),
        ('astronaut', root/'people-reference/single.png', ('astronaut|space suit|spacesuit',)),
    ]
    cartoon = Image.new('RGB', (320, 260), '#e1f4fc')
    draw = ImageDraw.Draw(cartoon)
    for x, color in [(90, '#ed9b40'), (230, '#9691d5')]:
        draw.polygon([(x-47,110),(x-45,30),(x-7,75)],fill=color,outline='black',width=5)
        draw.polygon([(x+47,110),(x+45,30),(x+7,75)],fill=color,outline='black',width=5)
        draw.ellipse((x-50,70,x+50,174),fill=color,outline='black',width=5)
        for offset in (-18,18):
            draw.ellipse((x+offset-8,99,x+offset+8,121),fill='white',outline='black',width=2)
            draw.ellipse((x+offset-4,105,x+offset+4,115),fill='black')
        draw.polygon([(x-8,129),(x+8,129),(x,141)],fill='#333333')
        draw.arc((x-22,129,x+22,153),0,180,fill='black',width=3)
    image_path = output/'cartoon-cats.png'
    cartoon.save(image_path)
    fixtures.append(('cartoon',image_path,('cartoon|drawing|illustration|animated','cat|kitten')))
    return fixtures


def run(mode, model_path, root, output, side, indexer_path, worker_decode, optimize):
    try:
        import psutil
        process = psutil.Process()
        def resident_bytes():
            return process.memory_info().rss
    except ImportError:
        import resource
        def resident_bytes():
            return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024
    output.mkdir(parents=True, exist_ok=True)
    stopped = Event()
    peak = [resident_bytes()]
    def sample_memory():
        while not stopped.wait(.05):
            peak[0] = max(peak[0], resident_bytes())
    monitor = Thread(target=sample_memory, daemon=True)
    monitor.start()
    rows = []
    try:
        start = time.perf_counter()
        if mode == 'baseline':
            captioner = OnnxPhotoCaptioner(model_path)
        else:
            from services.worker.florence_caption import FlorencePhotoCaptioner
            captioner = FlorencePhotoCaptioner(model_path, vision_side=side, optimize=optimize)
        indexer = None
        if indexer_path is not None:
            from services.worker.photo_visuals import OnnxPhotoIndexer
            indexer = OnnxPhotoIndexer(indexer_path)
        initialized = time.perf_counter() - start
        for name, path, expected in cases(root, output):
            raw = path.read_bytes()
            prepared = None if worker_decode else prepare_pixels(raw)
            labels = None
            if indexer:
                labels = (indexer.index(raw) if worker_decode else indexer.index_prepared(prepared))['labels']
            start = time.perf_counter()
            try:
                caption = (captioner.describe(raw) if worker_decode else captioner.describe_prepared(prepared)) or ''
            except CaptionUnavailable:
                caption = ''
            elapsed = time.perf_counter() - start
            matched = [group for group in expected if re.search(r'\b(' + group + r')s?\b', caption, re.I)]
            row = dict(case=name, caption=caption, expected=list(expected), matched=matched,
                       count_error=count_error(name, caption), seconds=round(elapsed,3))
            if labels is not None:
                row['visual_labels'] = labels
            rows.append(row)
            print(json.dumps(row), flush=True)
    finally:
        stopped.set()
        monitor.join()
    report = dict(model=mode, vision_side=side if mode!='baseline' else 224, worker_decode=worker_decode,
                  optimized=optimize,
                  initialization_seconds=round(initialized,3),
                  peak_rss_mib=round(peak[0]/1048576), median_seconds=round(statistics.median(row['seconds'] for row in rows),3),
                  matched=sum(len(row['matched']) for row in rows), total=sum(len(row['expected']) for row in rows),
                  count_errors=sum(row['count_error'] for row in rows), cases=rows)
    memory_peak = Path('/sys/fs/cgroup/memory.peak')
    if memory_peak.exists():
        report['container_peak_mib'] = round(int(memory_peak.read_text())/1048576)
    name = 'baseline' if mode=='baseline' else f'florence-{side}' + ('-optimized' if optimize else '')
    (output/(name+'.json')).write_text(json.dumps(report, indent=2),encoding='utf-8')
    print(json.dumps({key:value for key,value in report.items() if key!='cases'}), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode',choices=('baseline','florence'),required=True)
    parser.add_argument('--model',type=Path,required=True)
    parser.add_argument('--root',type=Path,default=Path('output/photo-search'))
    parser.add_argument('--output',type=Path,default=Path('output/vision-upgrade'))
    parser.add_argument('--side',type=int,choices=(224,384,512,576,768),default=768)
    parser.add_argument('--photo-indexer',type=Path)
    parser.add_argument('--worker-decode',action='store_true')
    parser.add_argument('--optimize',action='store_true')
    args = parser.parse_args()
    run(args.mode,args.model,args.root,args.output,args.side,args.photo_indexer,args.worker_decode,args.optimize)
