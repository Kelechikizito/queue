// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/**
 * @title HederaTokens
 * @author Kelechi Kizito Ugwu
 * @notice Links a Hedera token (HTS) to the calling contract, so it can hold that token.
 * @dev On Hedera an account must be associated with a token before it can receive it. The Hedera Token
 *      Service precompile at `0x167` does it and answers with a response code; 22 is SUCCESS.
 */
library HederaTokens {
    /*//////////////////////////////////////////////////////////////
                                 ERRORS
    //////////////////////////////////////////////////////////////*/

    /// @dev -1 means the precompile did not answer at all (not on Hedera, or it reverted).
    error HederaTokens__AssociateFailed(int64 code);

    /*//////////////////////////////////////////////////////////////
                            STATE VARIABLES
    //////////////////////////////////////////////////////////////*/

    address internal constant HTS = address(0x167);
    int64 internal constant SUCCESS = 22;

    /*//////////////////////////////////////////////////////////////
                           INTERNAL FUNCTIONS
    //////////////////////////////////////////////////////////////*/

    /// @dev Associates `token` with `address(this)`. Reverts unless HTS answers SUCCESS.
    function associate(address token) internal {
        (bool ok, bytes memory result) =
            HTS.call(abi.encodeWithSignature("associateToken(address,address)", address(this), token));
        int64 code = ok && result.length == 32 ? abi.decode(result, (int64)) : int64(-1);
        if (code != SUCCESS) revert HederaTokens__AssociateFailed(code);
    }
}
