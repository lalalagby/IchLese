"""Apply the book converter's memory budget in its disposable process."""
import sys

BOOK_MEMORY_BYTES = 1024 ** 3


def limit_book_memory():
    if sys.platform != "win32":
        import resource
        _, hard = resource.getrlimit(resource.RLIMIT_AS)
        limit = BOOK_MEMORY_BYTES if hard == resource.RLIM_INFINITY else min(BOOK_MEMORY_BYTES, hard)
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
        return

    import ctypes as ct
    from ctypes import wintypes as win

    class BasicLimits(ct.Structure):
        _fields_ = [
            ("process_time", ct.c_int64), ("job_time", ct.c_int64), ("flags", win.DWORD),
            ("working_set_min", ct.c_size_t), ("working_set_max", ct.c_size_t),
            ("active_processes", win.DWORD), ("affinity", ct.c_size_t),
            ("priority", win.DWORD), ("scheduling", win.DWORD),
        ]

    class ExtendedLimits(ct.Structure):
        _fields_ = [
            ("basic", BasicLimits), ("io_counters", ct.c_uint64 * 6),
            ("process_memory", ct.c_size_t), ("job_memory", ct.c_size_t),
            ("peak_process_memory", ct.c_size_t), ("peak_job_memory", ct.c_size_t),
        ]

    kernel = ct.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.argtypes = (ct.c_void_p, win.LPCWSTR)
    kernel.CreateJobObjectW.restype = win.HANDLE
    kernel.SetInformationJobObject.argtypes = (win.HANDLE, ct.c_int, ct.c_void_p, win.DWORD)
    kernel.AssignProcessToJobObject.argtypes = (win.HANDLE, win.HANDLE)
    kernel.GetCurrentProcess.restype = win.HANDLE
    kernel.CloseHandle.argtypes = (win.HANDLE,)

    job = kernel.CreateJobObjectW(None, None)
    if not job:
        raise ct.WinError(ct.get_last_error())
    try:
        limits = ExtendedLimits()
        limits.basic.flags = 0x100  # JOB_OBJECT_LIMIT_PROCESS_MEMORY
        limits.process_memory = BOOK_MEMORY_BYTES
        if not kernel.SetInformationJobObject(job, 9, ct.byref(limits), ct.sizeof(limits)):
            raise ct.WinError(ct.get_last_error())
        if not kernel.AssignProcessToJobObject(job, kernel.GetCurrentProcess()):
            raise ct.WinError(ct.get_last_error())
    finally:
        # Windows retains the job and its limits while its assigned process lives.
        kernel.CloseHandle(job)
