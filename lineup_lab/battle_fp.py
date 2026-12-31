"""5.1 核算用的 TrueSync 有限定点运算，参数与返回值（除 fp 的入参）都是 Q32.32 原码。

对应快照 Game.ThirdParty/TrueSync/FP.cs 第 8–54、62006–62025、62131–62179、
62495–62543 行。在普通有限数值域内保留乘除顺序和舍入。溢出、除零及保留码不作
客户端异常模拟，显式报错，调用端若有专门的饱和分支应在调用前处理。
"""

ONE = 1 << 32
MAX_VALUE = (1 << 63) - 2


def _check(raw: int) -> int:
    if not -MAX_VALUE <= raw <= MAX_VALUE:
        raise OverflowError("超出 TrueSync 有限定点范围")
    return raw


def fp(n: int | float) -> int:
    """整数直接移位，普通浮点按双精度输入，乘比例尺后向零截断。"""
    if type(n) not in (float, int) or not -2**31 < n < 2**31:
        raise ValueError("输入应为有限且在定点范围内的数值")
    return _check(int(n * ONE))


def mul(a: int, b: int) -> int:
    """有符号乘积右移 32 位，负值向下取整。"""
    return _check((a * b) >> 32)


def div(a: int, b: int) -> int:
    """取最接近值，恰好半个刻度时向远离零的方向舍入。"""
    if b == 0:
        raise ZeroDivisionError("无效的定点除数")
    v = ((abs(a) << 33) // abs(b) + 1) >> 1
    return _check(-v if (a < 0) != (b < 0) else v)
