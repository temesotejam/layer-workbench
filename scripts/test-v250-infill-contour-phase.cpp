// Synthetic selection policy regression, not a full OrcaSlicer graph test.
#include <cassert>
#include <cstddef>
#include <iostream>
#include <algorithm>

static bool accept(std::size_t joins, std::size_t best_joins, bool backwards) {
    return
#include "phase-condition.inc"
        ;
}

int main() {
    unsigned cases = 0;
    for (std::size_t primary = 0; primary <= 12; ++primary)
        for (std::size_t forward = 0; forward <= 12; ++forward)
            for (std::size_t backward = 0; backward <= 12; ++backward) {
                std::size_t best = primary;
                int selected = 0;
                if (accept(forward, best, false)) { best = forward; selected = 1; }
                if (accept(backward, best, true)) { best = backward; selected = 2; }
                const auto maximum = std::max({primary, forward, backward});
                const int expected = forward == maximum ? 1 : primary == maximum ? 0 : 2;
                assert(best == maximum);
                assert(selected == expected);
                ++cases;
            }
    std::cout << "PASS: " << cases << " join-count triples, forward-first tie policy\n";
}
