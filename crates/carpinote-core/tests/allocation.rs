use std::alloc::{GlobalAlloc, Layout, System};
use std::io::{Cursor, Write};
use std::sync::atomic::{AtomicUsize, Ordering};

struct CountingAllocator;

static CURRENT: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

fn record_alloc(size: usize) {
    let now = CURRENT
        .fetch_add(size, Ordering::Relaxed)
        .saturating_add(size);
    PEAK.fetch_max(now, Ordering::Relaxed);
}

fn record_free(size: usize) {
    let _ = CURRENT.try_update(Ordering::Relaxed, Ordering::Relaxed, |current| {
        Some(current.saturating_sub(size))
    });
}

unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let ptr = unsafe { System.alloc(layout) };
        if !ptr.is_null() {
            record_alloc(layout.size());
        }
        ptr
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let ptr = unsafe { System.alloc_zeroed(layout) };
        if !ptr.is_null() {
            record_alloc(layout.size());
        }
        ptr
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        record_free(layout.size());
        unsafe { System.dealloc(ptr, layout) };
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        let out = unsafe { System.realloc(ptr, layout, new_size) };
        if !out.is_null() {
            if new_size >= layout.size() {
                record_alloc(new_size - layout.size());
            } else {
                record_free(layout.size() - new_size);
            }
        }
        out
    }
}

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

const DEPTH: usize = 64 * 1024 * 1024;

fn deep_zip() -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("meta.json", stored).unwrap();
    zip.write_all(br#"{"version":3}"#).unwrap();
    zip.start_file("doc.json", stored).unwrap();
    zip.write_all(br#"{"a":"#).unwrap();
    let opens = vec![b'['; 64 * 1024];
    let closes = vec![b']'; 64 * 1024];
    let mut remaining = DEPTH;
    while remaining > 0 {
        let chunk = remaining.min(opens.len());
        zip.write_all(&opens[..chunk]).unwrap();
        remaining -= chunk;
    }
    let mut remaining = DEPTH;
    while remaining > 0 {
        let chunk = remaining.min(closes.len());
        zip.write_all(&closes[..chunk]).unwrap();
        remaining -= chunk;
    }
    zip.write_all(br#","version":3}"#).unwrap();
    zip.finish().unwrap().into_inner()
}

#[test]
fn deep_nesting_source_version_is_v3_and_allocation_bounded() {
    let bytes = deep_zip();
    CURRENT.store(0, Ordering::Relaxed);
    PEAK.store(0, Ordering::Relaxed);
    let version = carpinote_core::source_version(&bytes);
    let peak = PEAK.load(Ordering::Relaxed);
    assert_eq!(version, 3);
    let threshold = DEPTH / 4 + 64 * 1024;
    assert!(
        peak < threshold,
        "peak allocation {peak} bytes exceeded {threshold} bytes"
    );
}
